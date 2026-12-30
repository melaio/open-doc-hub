// US-H7.5: how the hub runs the `git` CLI (spec H7 decision of 2026-12-14: the CLI in the image, not a JavaScript
// library) with the guards of spec H7's NFR "Git safety": no hooks, no prompts, no system or user git config, only the
// https and ssh protocols, no submodules, no LFS smudge, symlinks checked out as plain files, no redirects, a 60 s
// timeout and, for a clone, a size limit. A credential never goes into a URL or a file of the repo: a token is an HTTP
// header given through the environment (GIT_CONFIG_*), a deploy key a 0600 file in a temp folder deleted after the run.
import { spawn } from "node:child_process";
import { copyFile, lstat, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HubError } from "../storage/errors";

export const GIT_TIMEOUT_MS = 60_000;
const MB = 1024 * 1024;
/** What a run keeps of a tool's output: ls-remote of a big repo stays far below it. */
const OUTPUT_LIMIT = 8 * MB;
/** How often a clone's size is measured. */
const WATCH_MS = 200;
const PATH = process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin";

/**
 * The credential of a run. ssh: `knownHosts` is the workspace's file; a run with `keepHosts` false (a test, which
 * writes nothing) works on a copy of it.
 */
export type GitAuth =
  | { kind: "none" }
  | { kind: "token"; token: string }
  | { kind: "ssh"; privateKey: string; knownHosts: string; keepHosts: boolean };

export interface GitRun {
  cwd?: string;
  auth?: GitAuth;
  timeoutMs?: number;
  /** Tests: the CA the remote's TLS certificate is checked against (http.sslCAInfo). */
  caFile?: string;
  /** A clone: git is stopped with 413 once `dir` holds more than `maxMb`. */
  watch?: { dir: string; maxMb: number };
}

/** The settings of every run, given through the environment, never written to a file. */
const SAFE: readonly (readonly [string, string])[] = [
  ["core.hooksPath", "/dev/null"],
  ["core.symlinks", "false"],
  ["core.fsmonitor", "false"],
  ["protocol.allow", "never"],
  ["protocol.https.allow", "always"],
  ["protocol.ssh.allow", "always"],
  ["submodule.recurse", "false"],
  ["http.followRedirects", "false"],
  ["credential.helper", ""],
  ["advice.detachedHead", "false"],
];

/** A shell word, for GIT_SSH_COMMAND (git runs it through the shell). */
const quoted = (s: string): string => `'${s.replaceAll("'", `'"'"'`)}'`;

/** A token as HTTP Basic credentials: `user:token` as given, or the token alone under x-access-token. */
const basicOf = (token: string): string => Buffer.from(token.indexOf(":") > 0 ? token : `x-access-token:${token}`).toString("base64");

/** AC4: a clone over HUB_GIT_MAX_MB. */
export const tooBig = (maxMb: number): HubError =>
  new HubError(413, `the repository is over HUB_GIT_MAX_MB (${maxMb} MB): nothing was changed`);

/** US-H11.2/AC4: what a remote may repeat of the token in its messages: its Basic form, the token, and its part after `user:`. */
const formsOf = (token: string): string[] => [basicOf(token), token, token.slice(token.indexOf(":") + 1)].filter(Boolean);

/** The tool's own message (its last fatal:, error: or remote: line), without the progress lines and with `hide` masked. */
function failure(cmd: string, stderr: string, hide: string[] = []): HubError {
  const lines = hide.reduce((text, secret) => text.replaceAll(secret, "***"), stderr).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const said = [...lines].reverse().find((l) => /^(fatal|error|remote):/i.test(l)) ?? lines.at(-1) ?? `${cmd} failed`;
  return new HubError(422, `${cmd}: ${said.slice(0, 500)}`);
}

/** The bytes of the files under `dir` (0 while it doesn't exist). */
export async function dirBytes(dir: string): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  let total = 0;
  for (const e of entries) {
    const abs = join(dir, e.name);
    if (e.isDirectory()) total += await dirBytes(abs);
    else total += (await lstat(abs).catch(() => undefined))?.size ?? 0;
  }
  return total;
}

interface Spawn { cmd: string; args: string[]; env: NodeJS.ProcessEnv; timeoutMs: number; cwd?: string; watch?: GitRun["watch"]; hide?: string[] }

/** Runs `cmd` without a shell: its stdout, or a HubError (422 with its message, 504 on the timeout, 413 over the size). */
function exec({ cmd, args, env, timeoutMs, cwd, watch, hide }: Spawn): Promise<string> {
  return new Promise((resolve, reject) => {
    // A process group of its own, so that stop ends git's helpers too: git-remote-https would go on waiting for a host that
    // hangs, and hold the output open (H14.5).
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let kept = 0;
    const keep = (into: Buffer[]) => (b: Buffer) => {
      if (kept >= OUTPUT_LIMIT) return;
      into.push(b);
      kept += b.length;
    };
    child.stdout.on("data", keep(out));
    child.stderr.on("data", keep(err));
    let stopped: HubError | undefined;
    const stop = (e: HubError) => {
      if (stopped) return;
      stopped = e;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has just ended.
      }
    };
    const timer = setTimeout(() => stop(new HubError(504, `${cmd} stopped after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    let measuring = false;
    const measure = (w: { dir: string; maxMb: number }) => {
      if (measuring) return;
      measuring = true;
      void dirBytes(w.dir)
        .then((n) => {
          if (n > w.maxMb * MB) stop(tooBig(w.maxMb));
        })
        .finally(() => {
          measuring = false;
        });
    };
    const watcher = watch ? setInterval(measure, WATCH_MS, watch) : undefined;
    const done = () => {
      clearTimeout(timer);
      if (watcher) clearInterval(watcher);
    };
    child.on("error", (e: NodeJS.ErrnoException) => {
      done();
      reject(new HubError(500, e.code === "ENOENT" ? `${cmd} is not installed on the hub` : `${cmd}: ${e.message}`));
    });
    child.on("close", (code) => {
      done();
      if (stopped) reject(stopped);
      else if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else reject(failure(cmd, Buffer.concat(err).toString("utf8"), hide));
    });
  });
}

/** Runs git with SAFE, the run's credential and, for a clone, the size watch: its stdout. */
export async function runGit(args: string[], opts: GitRun = {}): Promise<string> {
  // An empty HOME of its own: no ~/.gitconfig, ~/.ssh or credential store of the hub's user is read.
  const home = await mkdtemp(join(tmpdir(), "beepost-hub-git-"));
  try {
    const config: [string, string][] = SAFE.map(([k, v]) => [k, v]);
    if (opts.caFile) config.push(["http.sslCAInfo", opts.caFile]);
    const auth: GitAuth = opts.auth ?? { kind: "none" };
    if (auth.kind === "token") config.push(["http.extraHeader", `Authorization: Basic ${basicOf(auth.token)}`]);
    let ssh = "ssh -F /dev/null -o BatchMode=yes -o IdentityAgent=none -o ConnectTimeout=20";
    if (auth.kind === "ssh") {
      const key = join(home, "deploy-key");
      await writeFile(key, auth.privateKey.endsWith("\n") ? auth.privateKey : `${auth.privateKey}\n`, { mode: 0o600 });
      let hosts = auth.knownHosts;
      if (!auth.keepHosts) {
        hosts = join(home, "known_hosts");
        await copyFile(auth.knownHosts, hosts).catch(() => undefined);
      }
      ssh += ` -i ${quoted(key)} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${quoted(hosts)}`;
    } else {
      ssh += " -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/dev/null";
    }
    const env: NodeJS.ProcessEnv = {
      PATH,
      HOME: home,
      TMPDIR: tmpdir(),
      LANG: "C",
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_LFS_SKIP_SMUDGE: "1",
      GIT_ALLOW_PROTOCOL: "https:ssh",
      GIT_PROTOCOL_FROM_USER: "0",
      GIT_SSH_COMMAND: ssh,
      GIT_CONFIG_COUNT: String(config.length),
    };
    config.forEach(([k, v], i) => {
      env[`GIT_CONFIG_KEY_${i}`] = k;
      env[`GIT_CONFIG_VALUE_${i}`] = v;
    });
    const hide = auth.kind === "token" ? formsOf(auth.token) : undefined;
    return await exec({ cmd: "git", args, env, timeoutMs: opts.timeoutMs ?? GIT_TIMEOUT_MS, cwd: opts.cwd, watch: opts.watch, hide });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

/** AC1: a new ed25519 key pair in OpenSSH's formats (ssh-keygen, from openssh-client). */
export async function newDeployKey(comment: string): Promise<{ privateKey: string; publicKey: string }> {
  const dir = await mkdtemp(join(tmpdir(), "beepost-hub-key-"));
  try {
    const file = join(dir, "key");
    await exec({ cmd: "ssh-keygen", args: ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", file], env: { PATH, HOME: dir }, timeoutMs: 10_000 });
    return { privateKey: await readFile(file, "utf8"), publicKey: (await readFile(`${file}.pub`, "utf8")).trim() };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
