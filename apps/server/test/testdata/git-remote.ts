// H14.2 — a git host for the tests of many sources: local bare repos that git http-backend serves over HTTPS, with a
// self-signed certificate the hub is told to trust. Repos under private/ refuse every caller. H14.4: a repo can be down, and
// its commits are read back. H14.5: a repo can hang. H14.8: repos under locked/ are for callers with SHARED_TOKEN alone.
import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
};
const git = (args: string[], cwd: string) => run("git", args, { cwd, env: GIT_ENV });
/** What a git command run in `dir` prints. */
export const gitIn = async (args: string[], dir: string): Promise<string> => (await git(args, dir)).stdout.trim();

/** The token that opens the repos under locked/. */
export const SHARED_TOKEN = "glpat-shared-token-0123456789";
const SHARED_BASIC = `Basic ${Buffer.from(`x-access-token:${SHARED_TOKEN}`).toString("base64")}`;

export interface GitRemote {
  /** The certificate the hub trusts (GitOptions.caFile). */
  caFile: string;
  /** The address of repo `name`, there or not. */
  url(name: string): string;
  /** A bare repo `name` whose main branch holds `files`. */
  repo(name: string, files: Record<string, string | Buffer>): Promise<void>;
  /** A new commit of `files` (null: deleted) on the main branch of repo `name`, after what was pushed to it; answers its id. */
  commit(name: string, files: Record<string, string | Buffer | null>): Promise<string>;
  /** The id of the last commit on the main branch of repo `name`. */
  head(name: string): Promise<string>;
  /** The commits on the main branch of repo `name` after `commit`, oldest first: the author and the files each changed. */
  since(name: string, commit: string): Promise<{ author: string; files: string[] }[]>;
  /** `file` on the main branch of repo `name`. */
  text(name: string, file: string): Promise<string>;
  /** Repo `name` answers 503 to every call, until `up`. */
  down(name: string): void;
  /** Repos `names` take every call and never answer it, until `up`. */
  hang(...names: string[]): void;
  /** How many calls hang now. */
  held(): number;
  /** Every repo answers again; the calls that hang are cut off. */
  up(): void;
  close(): Promise<void>;
}

interface Trouble { down: Set<string>; stuck: Set<string>; held: Set<ServerResponse> }

function gitServer(repos: string, key: Buffer, cert: Buffer, { down, stuck, held }: Trouble): Server {
  return createServer({ key, cert }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    if (url.pathname.startsWith("/private/") || (url.pathname.startsWith("/locked/") && req.headers.authorization !== SHARED_BASIC)) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="docs"' });
      res.end();
      return;
    }
    const isOneOf = (names: Set<string>): boolean => [...names].some((name) => url.pathname.startsWith(`/${name}.git/`));
    if (isOneOf(stuck)) {
      held.add(res);
      res.on("close", () => held.delete(res));
      return;
    }
    if (isOneOf(down)) {
      req.resume();
      res.writeHead(503);
      res.end("down");
      return;
    }
    const cgi = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_PROJECT_ROOT: repos, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET", CONTENT_TYPE: String(req.headers["content-type"] ?? ""),
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""), HTTP_GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
        REMOTE_ADDR: "127.0.0.1", REMOTE_USER: "docs",
      },
    });
    cgi.stdin.on("error", () => undefined);
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let started = false;
    cgi.stdout.on("data", (chunk: Buffer) => {
      if (started) {
        res.write(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      const headers: Record<string, string> = {};
      for (const line of head.subarray(0, end).toString("latin1").split("\r\n")) {
        const at = line.indexOf(":");
        const name = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else if (name) headers[name] = value;
      }
      res.writeHead(status, headers);
      started = true;
      res.write(head.subarray(end + 4));
    });
    cgi.on("close", () => {
      if (!started) res.writeHead(500);
      res.end();
    });
  });
}

/** Writes `files` in the working tree `work` and commits them. */
async function committed(work: string, files: Record<string, string | Buffer | null>): Promise<void> {
  for (const [file, body] of Object.entries(files)) {
    if (body === null) {
      await rm(join(work, file));
      continue;
    }
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), body);
  }
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", "docs"], work);
}

export async function startGitRemote(): Promise<GitRemote> {
  const root = await mkdtemp(join(tmpdir(), "beepost-hub-remote-"));
  const repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
  const key = join(root, "tls.key");
  const caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  const down = new Set<string>();
  const stuck = new Set<string>();
  const held = new Set<ServerResponse>();
  const server = gitServer(repos, await readFile(key), await readFile(caFile), { down, stuck, held });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    caFile,
    url: (name) => `${base}/${name}.git`,
    async repo(name, files) {
      const work = join(root, "work", name);
      await mkdir(work, { recursive: true });
      await git(["init", "-q", "-b", "main"], work);
      await committed(work, files);
      const bare = join(repos, `${name}.git`);
      await mkdir(dirname(bare), { recursive: true });
      await git(["clone", "-q", "--bare", work, bare], root);
    },
    async commit(name, files) {
      const work = join(root, "work", name);
      // The hub pushes its saves here too: they are taken first.
      await git(["pull", "-q", "--rebase", join(repos, `${name}.git`), "main"], work);
      await committed(work, files);
      await git(["push", "-q", join(repos, `${name}.git`), "main"], work);
      return (await git(["rev-parse", "HEAD"], work)).stdout.trim();
    },
    head: (name) => gitIn(["rev-parse", "main"], join(repos, `${name}.git`)),
    async since(name, commit) {
      const log = await gitIn(["log", "--reverse", "--no-renames", "--name-only", "--format=%x01%an <%ae>", `${commit}..main`], join(repos, `${name}.git`));
      return log.split("\x01").filter(Boolean).map((entry) => {
        const [author, ...files] = entry.split("\n").filter(Boolean);
        return { author: author!, files };
      });
    },
    text: async (name, file) => (await git(["show", `main:${file}`], join(repos, `${name}.git`))).stdout,
    down: (name) => void down.add(name),
    hang: (...names) => names.forEach((name) => stuck.add(name)),
    held: () => held.size,
    up() {
      down.clear();
      stuck.clear();
      for (const res of held) res.destroy();
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    },
  };
}
