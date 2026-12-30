// US-H11.1/AC1, AC3, AC4 — readSpecs reads the specs and stories of a bare git clone at any commit, without a
// checkout, imports nothing from apps/ (AC1); a malformed file becomes a problem with its path and reason, and every
// other file is still read (AC3); a file over 4 MB is a problem and is not read (AC4).
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { readSpecs, type GitRunner } from "../src/index";

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Octo", GIT_AUTHOR_EMAIL: "octo@example.test", GIT_COMMITTER_NAME: "Octo", GIT_COMMITTER_EMAIL: "octo@example.test",
};
const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout;

/** A bare repo with one commit per entry of `commits`, each a set of files to write; its gitDir and each commit's sha. */
async function bareRepo(root: string, commits: Record<string, string | Buffer>[]): Promise<{ gitDir: string; shas: string[] }> {
  const work = join(root, "work");
  await mkdir(work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  const shas: string[] = [];
  for (const files of commits) {
    for (const [file, body] of Object.entries(files)) {
      await mkdir(dirname(join(work, file)), { recursive: true });
      await writeFile(join(work, file), body);
    }
    await git(["add", "-A"], work);
    await git(["commit", "-q", "-m", "change"], work);
    shas.push((await git(["rev-parse", "HEAD"], work)).trim());
  }
  const gitDir = join(root, "bare.git");
  await git(["clone", "-q", "--bare", work, gitDir]);
  return { gitDir, shas };
}

const runnerFor = (gitDir: string): GitRunner => (args: string[]) => git(["-C", gitDir, ...args]);

const reasons = (problems: { file: string; reason: string }[]): string[] =>
  problems.map((p) => (p.file ? `${p.file}: ${p.reason}` : p.reason)).sort();

describe("AC1 readSpecs reads a bare clone at any commit, without a checkout", () => {
  it("reads the specs and stories as they are at the given commit, not the latest one", async () => {
    const root = await mkdtemp(join(tmpdir(), "specs-read-"));
    const story = (status: string, done: string) =>
      `---\nid: US-P1.1.1\ntitle: Pay\nstatus: ${status}\n---\n- [${done}] **AC1** It pays.\n- [ ] AC2 It prints.\n`;
    const { gitDir, shas } = await bareRepo(root, [
      {
        "specs/P1-pay/spec.md": "---\nid: P1\ntitle: Pay online\nstatus: draft\n---\n# P1\n\nPeople pay.\n",
        "specs/P1-pay/design.md": "# Design\n",
        "specs/P1-pay/US-P1.1.1.md": story("todo", " "),
      },
      {
        "specs/P1-pay/spec.md": "---\nid: P1\ntitle: Pay online\nstatus: approved\n---\n",
        "specs/P1-pay/US-P1.1.1.md": story("review", "x"),
        "specs/P1-pay/reports/US-P1.1.1.md": "# Report\n",
      },
    ]);
    const runner = runnerFor(gitDir);

    const old = await readSpecs(runner, shas[0], "specs");
    const now = await readSpecs(runner, "HEAD", "specs");

    expect(old.commit).toBe(shas[0]);
    expect(old.problems).toHaveLength(0);
    expect(old.specs).toHaveLength(1);
    expect({ id: old.specs[0]?.id, title: old.specs[0]?.title, status: old.specs[0]?.status, goal: old.specs[0]?.goal }).toEqual({
      id: "P1", title: "Pay online", status: "draft", goal: "People pay.",
    });
    expect(old.stories).toHaveLength(1);
    expect({ id: old.stories[0]?.id, status: old.stories[0]?.status, acDone: old.stories[0]?.acDone, ac: old.stories[0]?.ac.length, report: old.stories[0]?.report })
      .toEqual({ id: "US-P1.1.1", status: "todo", acDone: 0, ac: 2, report: "" });

    expect(now.specs[0]?.status).toBe("approved");
    expect({ status: now.stories[0]?.status, acDone: now.stories[0]?.acDone, report: now.stories[0]?.report })
      .toEqual({ status: "review", acDone: 1, report: "specs/P1-pay/reports/US-P1.1.1.md" });
  });

  it("rejects a rev that is not a single commit", async () => {
    const root = await mkdtemp(join(tmpdir(), "specs-read-"));
    const { gitDir } = await bareRepo(root, [{ "specs/P1/spec.md": "---\nid: P1\n---\n" }]);
    const runner = runnerFor(gitDir);
    for (const rev of ["no-such-branch", "--all", ""]) {
      await expect(readSpecs(runner, rev, "specs"), rev).rejects.toThrow();
    }
  });

  it("reads the files beside one that is not UTF-8", async () => {
    const root = await mkdtemp(join(tmpdir(), "specs-read-"));
    const { gitDir } = await bareRepo(root, [{
      "specs/P1/US-P1.1.md": Buffer.from("---\nid: US-P1.1\ntitle: caf\xe9\n---\n", "latin1"),
      "specs/P1/US-P1.2.md": "---\nid: US-P1.2\ntitle: Café\n---\n",
      "specs/P1/spec.md": "---\nid: P1\ntitle: One\n---\n",
    }]);
    const set = await readSpecs(runnerFor(gitDir), "HEAD", "specs");

    expect(set.problems).toEqual([]);
    expect(set.stories.map((s) => s.title)).toEqual(["caf\uFFFD", "Café"]);
    expect(set.specs[0]?.title).toBe("One");
  });

  it("imports nothing from apps/", async () => {
    const dir = join(import.meta.dirname, "..", "src");
    for (const name of await readdir(dir, { recursive: true })) {
      if (!name.endsWith(".ts")) continue;
      const text = await readFile(join(dir, name), "utf8");
      expect(text, name).not.toMatch(/\bfrom\s+["'][^"']*\bapps\//);
      expect(text, name).not.toMatch(/\brequire\(\s*["'][^"']*\bapps\//);
    }
  });
});

describe("AC3 a malformed file becomes a problem with its path and reason; every other file is still read", () => {
  it("reports what is wrong in each bad file and still reads the good ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "specs-read-"));
    const { gitDir } = await bareRepo(root, [{
      "specs/P1/spec.md": "---\nid: P1\nid: P9\ntitle: One\n---\nSee [gone](../gone.md) and [ok](US-P1.1.md).\n",
      "specs/P1/US-P1.1.md": "---\nid: US-P1.1\ntitle: Good\nstatus: done\n---\n- [x] **AC1** Works.\n",
      "specs/P1/US-P1.2.md": "no frontmatter\n",
      "specs/P1/US-P1.3.md": "---\ntitle: No id\n---\n",
      "specs/P1/US-P1.4.md": "---\nid: US-P1.4\nstatus: finished\nafter: [US-P9.9]\n---\n",
      "specs/P1/P1.5-x.md": "---\nid: P1.5\nkind: chore\n---\n",
      "specs/P1/P1.6-notes.md": "Only notes, not an item.\n",
      "specs/P1/US-P1.7.md": "---\nid: US-P1.7\nafter: US-P1.8\n---\n",
      "specs/P1/US-P1.8.md": "---\nid: US-P1.8\nafter: US-P1.7\n---\n",
    }]);
    const set = await readSpecs(runnerFor(gitDir), "HEAD", "specs");

    expect(set.specs).toHaveLength(1);
    expect(set.specs[0]?.id).toBe("P1");
    expect(new Set(set.stories.map((s) => s.id))).toEqual(new Set(["US-P1.1", "US-P1.4", "US-P1.7", "US-P1.8"]));

    const all = reasons(set.problems);
    const expectReason = (file: string, part: string) =>
      expect(all.some((r) => r.startsWith(file ? `${file}:` : "") && r.includes(part)), all.join("\n")).toBe(true);
    expectReason("specs/P1/spec.md", "id");
    expectReason("specs/P1/spec.md", "../gone.md");
    expectReason("specs/P1/US-P1.2.md", "frontmatter");
    expectReason("specs/P1/US-P1.3.md", "id");
    expectReason("specs/P1/US-P1.4.md", "finished");
    expectReason("specs/P1/US-P1.4.md", "US-P9.9");
    expectReason("specs/P1/P1.5-x.md", "chore");
    expect(all).toContain("dependency cycle through US-P1.7");
    expect(all.some((r) => r.includes("P1.6-notes"))).toBe(false);
  });
});

describe("AC4 a file over 4 MB is a problem and is not read", () => {
  it("reports the oversized file without its content and still reads its siblings", async () => {
    const root = await mkdtemp(join(tmpdir(), "specs-read-"));
    const { gitDir } = await bareRepo(root, [{
      "specs/P1/spec.md": "---\nid: P1\ntitle: One\n---\n",
      "specs/P1/US-P1.1.md": "---\nid: US-P1.1\n---\n- [x] **AC1** Works.\n",
      "specs/P1/US-P1.2.md": `---\nid: US-P1.2\n---\n${"x".repeat(5 << 20)}`,
    }]);
    const set = await readSpecs(runnerFor(gitDir), "HEAD", "specs");

    expect(set.stories.map((s) => s.id)).toEqual(["US-P1.1"]);
    expect(set.specs).toHaveLength(1);
    const big = set.problems.find((p) => p.file === "specs/P1/US-P1.2.md");
    expect(big, JSON.stringify(set.problems)).toBeDefined();
    expect(big?.reason).toMatch(/4\s*MB/);
  });
});
