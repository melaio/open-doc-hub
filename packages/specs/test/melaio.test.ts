// US-H11.1/AC2 — readSpecs reads specs/ of melaio-one exactly as Melaio's own internal/specs does, at the same
// commit: each file's id, title, status, criteria count, ticked count, and the set's problems. Needs melaio-one and
// Go on the machine (MELAIO_ONE_DIR, default ../../../melaio-one, a sibling of this repo); without them it is
// skipped and says so. It writes nothing to melaio-one: the app's reader runs through a go test -overlay, and reads
// a clean extract of the commit, never melaio-one's own working tree.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { readSpecs, type SpecSet } from "../src/index";
import { TRICKY } from "./tricky";

const run = promisify(execFile);
const BIG = 256 * 1024 * 1024;
const appDir = resolve(process.env.MELAIO_ONE_DIR ?? "../../../melaio-one");

const git = async (args: string[], cwd?: string): Promise<string> => (await run("git", args, { cwd, maxBuffer: BIG })).stdout;

async function hasApp(): Promise<boolean> {
  try {
    await stat(join(appDir, "internal", "specs"));
    return true;
  } catch {
    return false;
  }
}

async function hasGo(): Promise<boolean> {
  try {
    await run("go", ["version"]);
    return true;
  } catch {
    return false;
  }
}

// The app leaves empty values out.
interface AppFolder {
  path: string; title: string; id?: string; status?: string; goal?: string; spec?: string; format?: string; docs?: string[]; archived?: boolean;
}
interface AppStory {
  path: string; folder: string; id: string; title: string; status: string; acAll: number; acDone: number;
  kind?: string; fr?: string; persona?: string; priority?: string; note?: string; report?: string; after?: string[]; archived?: boolean;
}
interface AppSet { folders: AppFolder[]; stories: AppStory[]; problems?: string[] }

// Laid over melaio-one's internal/specs by a go overlay (no file is written there): what Melaio's own reader gets
// for the extracted commit, with the criteria counts Summary() already derives.
const DUMP = `package specs

import (
	"encoding/json"
	"os"
	"testing"
)

func TestSpecparseDump(t *testing.T) {
	ix := NewIndex(os.Getenv("SPECPARSE_ROOT"), "specs", nil, "")
	if _, err := ix.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(ix.Summary())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(os.Getenv("SPECPARSE_OUT"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}
`;

/** What the app read, through the dump test above, laid over internal/specs with a go overlay. */
async function readWithApp(tmp: string, root: string): Promise<AppSet> {
  const dumpFile = join(tmp, "dump_test.go");
  await writeFile(dumpFile, DUMP);
  const out = join(tmp, "app.json");
  const overlayFile = join(tmp, "overlay.json");
  await writeFile(
    overlayFile,
    JSON.stringify({ Replace: { [join(appDir, "internal", "specs", "specparse_dump_test.go")]: dumpFile } }),
  );
  await run("go", ["test", "-count=1", "-overlay", overlayFile, "-run", "^TestSpecparseDump$", "./internal/specs"], {
    cwd: appDir,
    env: { ...process.env, SPECPARSE_ROOT: root, SPECPARSE_OUT: out },
    maxBuffer: BIG,
  });
  return JSON.parse(await readFile(out, "utf8")) as AppSet;
}

/** A repository with one commit of TRICKY. */
async function trickyRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "specs-tricky-"));
  for (const [file, body] of Object.entries(TRICKY)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), body);
  }
  await git(["init", "-q"], dir);
  await git(["add", "-A"], dir);
  await git(["-c", "user.name=Octo", "-c", "user.email=octo@example.test", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "tricky"], dir);
  return dir;
}

const problemString = (p: { file: string; reason: string }): string => (p.file ? `${p.file}: ${p.reason}` : p.reason);
/** Why a design's JSON can't be parsed is in Go's words there and in JavaScript's here. */
const sorted = (problems: string[]): string[] => problems.map((p) => p.replace(/(can't be read) \(.*\)$/, "$1")).sort();

const byPath = <T extends { path: string }>(items: T[]): T[] => items.sort((a, b) => (a.path < b.path ? -1 : 1));

/** Reads specs/ of the repository at `repo` in both ways, at its HEAD, and expects the same. */
async function sameAsMelaio(repo: string): Promise<SpecSet> {
  const tmp = await mkdtemp(join(tmpdir(), "specs-melaio-"));
  try {
    const root = join(tmp, "root");
    await mkdir(root);
    const head = (await git(["rev-parse", "HEAD"], repo)).trim();
    const tar = join(tmp, "head.tar");
    await git(["archive", "--output", tar, head], repo);
    await run("tar", ["-xf", tar], { cwd: root });

    const want = await readWithApp(tmp, root);
    const got = await readSpecs((args) => git(["-C", repo, ...args]), head, "specs");

    const folders = want.folders.filter((f) => f.format === "melaio" && f.path.startsWith("specs/"));
    expect(folders.length).toBeGreaterThan(0);
    expect(got.specs).toEqual(folders.map((f) => ({
      path: f.path, file: f.spec ?? "", id: f.id ?? "", title: f.title, status: f.status ?? "", goal: f.goal ?? "",
      design: f.docs?.[0] ?? "", archived: f.archived ?? false,
    })));

    const stories = want.stories.filter((s) => s.path.startsWith("specs/"));
    expect(stories.length).toBeGreaterThan(0);
    // By path: the app's order of two stories with the same id is not fixed.
    expect(byPath(got.stories.map(({ ac, ...s }) => ({ ...s, acAll: ac.length })))).toEqual(byPath(stories.map((s) => ({
      path: s.path, folder: s.folder, id: s.id, title: s.title, status: s.status, acAll: s.acAll, acDone: s.acDone,
      kind: s.kind ?? "", fr: s.fr ?? "", persona: s.persona ?? "", priority: s.priority ?? "", note: s.note ?? "",
      report: s.report ?? "", after: s.after ?? [], archived: s.archived ?? false,
    }))));

    expect(sorted(got.problems.map(problemString))).toEqual(sorted(want.problems ?? []));
    return got;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const available = (await hasApp()) && (await hasGo());
if (!available) {
  console.log(`melaio.test.ts: skipped — set MELAIO_ONE_DIR (looked at ${appDir}) and install Go to run it`);
}

describe("AC2 readSpecs matches melaio-one's internal/specs", () => {
  const maybe = available ? it : it.skip;

  maybe("on melaio-one's own specs/", async () => {
    await sameAsMelaio(appDir);
  }, 180_000);

  maybe("on files written in unusual ways", async () => {
    const repo = await trickyRepo();
    try {
      const got = await sameAsMelaio(repo);
      // The app's summary has no criteria texts: a slice's are its use case's.
      expect(got.stories.find((s) => s.id === "P1.1")?.ac.map((a) => a.text)).toEqual(["Shows as paid.", "New words.", "(optional) Kept.", "", ""]);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  }, 180_000);
});
