// US-H11.1 — the files of a repository at one commit, read with git and without a checkout.
import { posix } from "node:path";
import type { GitRunner } from "./types";

/** The biggest file that is read: the repository's content isn't the hub's own, so one file must not fill its memory. */
export const MAX_FILE = 4 * 1024 * 1024;
/** Objects named in one git command, which keeps its arguments short. */
const MAX_OBJECTS = 500;

interface Blob {
  object: string;
  size: number;
}

export class Tree {
  private constructor(
    private readonly run: GitRunner,
    readonly commit: string,
    private readonly blobs: Map<string, Blob>,
    private readonly dirs: Set<string>,
  ) {}

  /** Lists the paths of the repository at `rev`; throws when `rev` isn't one commit. */
  static async open(run: GitRunner, rev: string): Promise<Tree> {
    const commit = (await run(["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`])).trim();
    const list = await run(["ls-tree", "-r", "-l", "-z", "--full-tree", commit]);
    // The runner may cap its output: half a list would make good links look broken.
    if (list && !list.endsWith("\0")) throw new Error("git ls-tree: the list of files is cut short");
    const blobs = new Map<string, Blob>();
    const dirs = new Set(["."]);
    const addDir = (dir: string): void => {
      for (let d = dir; !dirs.has(d); d = posix.dirname(d)) dirs.add(d);
    };
    // <mode> <type> <object> <size>\t<path>\0
    for (const line of list.split("\0")) {
      const tab = line.indexOf("\t");
      if (tab < 0) continue;
      const [, type, object, size] = line.slice(0, tab).split(/ +/);
      const path = line.slice(tab + 1);
      if (type === "blob") {
        blobs.set(path, { object, size: Number(size) });
        addDir(posix.dirname(path));
      } else {
        addDir(path); // a submodule
      }
    }
    return new Tree(run, commit, blobs, dirs);
  }

  paths(): Iterable<string> {
    return this.blobs.keys();
  }

  isFile(path: string): boolean {
    return this.blobs.has(path);
  }

  exists(path: string): boolean {
    return this.blobs.has(path) || this.dirs.has(path);
  }

  /** The text of `paths`, by path. A file over MAX_FILE is left out: git isn't even asked for it. */
  async read(paths: string[]): Promise<Map<string, string>> {
    const wanted = new Map<string, number>(); // object -> size
    for (const p of paths) {
      const b = this.blobs.get(p);
      if (b && b.size <= MAX_FILE) wanted.set(b.object, b.size);
    }
    const texts = new Map<string, string>();
    let batch: Blob[] = [];
    let bytes = 0;
    for (const [object, size] of wanted) {
      if (batch.length === MAX_OBJECTS || bytes + size > MAX_FILE) {
        await this.show(batch, texts);
        batch = [];
        bytes = 0;
      }
      batch.push({ object, size });
      bytes += size;
    }
    await this.show(batch, texts);

    const out = new Map<string, string>();
    for (const p of paths) {
      const text = texts.get(this.blobs.get(p)?.object ?? "");
      if (text !== undefined) out.set(p, text);
    }
    return out;
  }

  /**
   * Reads blobs with one `git show`, which writes them one after the other, and cuts its output at their sizes. (`cat-file
   * --batch` would need a stdin, which the hub's runGit doesn't have.)
   */
  private async show(batch: Blob[], into: Map<string, string>): Promise<void> {
    if (batch.length === 0) return;
    const text = await this.run(["show", ...batch.map((b) => b.object)]);
    if (batch.length === 1) {
      into.set(batch[0].object, text);
      return;
    }
    const raw = Buffer.from(text);
    if (raw.length !== batch.reduce((n, b) => n + b.size, 0)) {
      // A file that isn't UTF-8 changed length when it was decoded, so the sizes no longer fit: read each alone.
      for (const b of batch) await this.show([b], into);
      return;
    }
    let at = 0;
    for (const b of batch) {
      into.set(b.object, raw.toString("utf8", at, at + b.size));
      at += b.size;
    }
  }
}
