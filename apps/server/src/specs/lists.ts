// US-H11.3: a spec repository's specs on one branch (SCR-SPEC-LIST; API-SPEC-LIST), read from the hub's clone with
// @beepost-hub/specs. US-H11.4: and one page of them (SCR-SPEC-DETAIL, SCR-SPEC-STORY, SCR-SPEC-DOC; API-SPEC-GET).
import { frontmatter, readSpecs, type GitRunner, type Problem, type Spec, type SpecSet, type Story } from "@beepost-hub/specs";
import { HubError } from "../storage/errors";
import type { SpecRepos } from "./repos";

export const SPECS_DIR = "specs";
/** Commits whose list is kept: the least recently used one goes first. */
const MAX_LISTS = 16;
/** The biggest file a page shows, as for the files @beepost-hub/specs reads. */
const MAX_PAGE = 4 * 1024 * 1024;

export interface SpecRow {
  /** The spec's folder, from the repository's root. */
  path: string;
  id: string;
  title: string;
  status: "draft" | "approved";
  archived: boolean;
  /** Stories done, out of `total`. */
  done: number;
  total: number;
  /** AC5: approved on this branch and not on the default one. */
  onlyHere: boolean;
}

export interface SpecListView {
  ref: string;
  defaultBranch: string;
  branches: string[];
  commit: string;
  /** AC6: the branch has a specs/ folder. */
  folder: boolean;
  specs: SpecRow[];
  problems: Problem[];
}

/** A story in a list; one that doesn't exist has only its id. */
export interface StoryRow {
  id: string;
  title: string;
  path: string;
  status: string;
  /** Criteria ticked, out of `total`. */
  done: number;
  total: number;
}

/** US-H11.4 (API-SPEC-GET): what a path under specs/ holds. */
export interface SpecPageView {
  kind: "spec" | "story" | "doc";
  /** The repository's git URL, for links to its other files. */
  url: string;
  ref: string;
  defaultBranch: string;
  commit: string;
  /** The file `body` is from; the folder when a spec has no spec.md. */
  path: string;
  /** Markdown, without the frontmatter. */
  body: string;
  /** The spec, also of a story. */
  spec: Omit<SpecRow, "onlyHere"> | null;
  /** The path of the spec's design.md, empty without one. */
  design: string;
  /** Of a spec, after the ones they wait for. */
  stories: StoryRow[];
  story: Story | null;
  /** The stories it waits for. */
  after: StoryRow[];
  report: { path: string; body: string } | null;
}

/** What was read of one commit, which never changes. */
interface CommitList {
  folder: boolean;
  specs: Omit<SpecRow, "onlyHere">[];
  problems: Problem[];
  set: SpecSet;
}

const storyRow = (s: Story): StoryRow => ({ id: s.id, title: s.title, path: s.path, status: s.status, done: s.acDone, total: s.ac.length });

/** What a spec is found by on another branch, where its folder may have moved. */
const keyOf = (s: { id: string; path: string }): string => s.id || s.path;

export class SpecLists {
  /** By repository and commit, the least recently used first. A promise, so that requests at once read a commit once. */
  private readonly lists = new Map<string, Promise<CommitList>>();

  constructor(private readonly repos: SpecRepos) {}

  /** AC1, AC2 (API-SPEC-LIST): the specs of branch `ref`, the default one without it; 404 for a branch that isn't there. */
  async list(ws: unknown, id: string, ref: unknown): Promise<SpecListView> {
    const { defaultBranch, run, branch, commits, commit } = await this.open(ws, id, ref);
    const base = commits.get(defaultBranch);
    const [here, main] = await Promise.all([
      this.at(id, commit, run),
      base && base !== commit ? this.at(id, base, run) : undefined,
    ]);
    const approved = new Set(main?.specs.filter((s) => s.status === "approved").map(keyOf));
    return {
      ref: branch,
      defaultBranch,
      branches: [...commits.keys()],
      commit,
      folder: here.folder,
      specs: here.specs.map((s) => ({ ...s, onlyHere: !!main && s.status === "approved" && !approved.has(keyOf(s)) })),
      problems: here.problems,
    };
  }

  /**
   * US-H11.4 (API-SPEC-GET): the spec's folder or the Markdown file at `path` under specs/, on branch `ref`. 404 for anything
   * else: only a regular file that git lists at exactly that path is read (AC7).
   */
  async page(ws: unknown, id: string, path: string, ref: unknown): Promise<SpecPageView> {
    const { url, defaultBranch, run, branch, commit } = await this.open(ws, id, ref);
    const file = `${SPECS_DIR}/${path.replace(/\/+$/, "")}`;
    const missing = () => new HubError(404, `no file ${file} on the branch ${branch}`);
    if (file.includes("\0") || file.split("/").some((p) => p === "" || p === "." || p === "..")) throw missing();

    const { set, specs } = await this.at(id, commit, run);
    const story = set.stories.find((s) => s.path === file);
    const spec = story ? undefined : set.specs.find((s) => file === s.path || file === s.file || file === s.design);
    // A spec's folder shows its spec.md; one without it has no text.
    const source = spec && file === spec.path ? spec.file : file;
    if (source && !/\.md$/i.test(source)) throw missing();
    const texts = await readFiles(run, commit, [source, story?.report ?? ""].filter(Boolean));
    const body = source ? texts.get(source) : "";
    if (body === undefined) throw missing();
    const report = story && texts.get(story.report);
    const folder = story?.folder ?? spec?.path;
    return {
      kind: story ? "story" : spec ? "spec" : "doc",
      url, ref: branch, defaultBranch, commit,
      path: source || file,
      body,
      spec: specs.find((s) => s.path === folder) ?? null,
      design: spec?.design ?? "",
      stories: spec ? set.stories.filter((s) => s.folder === spec.path).map(storyRow) : [],
      story: story ?? null,
      after: (story?.after ?? []).map((first) => {
        const found = set.stories.find((s) => s.id === first);
        return found ? storyRow(found) : { id: first, title: "", path: "", status: "", done: 0, total: 0 };
      }),
      report: story && report !== undefined ? { path: story.report, body: report } : null,
    };
  }

  /** Repository `id` at the last commit of branch `ref`, the default one without it; 404 for a branch that isn't there. */
  private async open(ws: unknown, id: string, ref: unknown) {
    const repo = await this.repos.reader(ws, id);
    const branch = ref === undefined || ref === "" ? repo.defaultBranch : String(ref);
    const commits = await branchesOf(repo.run);
    const commit = commits.get(branch);
    if (!commit) throw new HubError(404, `no branch ${branch} in this repository`);
    return { ...repo, branch, commits, commit };
  }

  private at(id: string, commit: string, run: GitRunner): Promise<CommitList> {
    const key = `${id} ${commit}`;
    const found = this.lists.get(key);
    const list = found ?? readList(run, commit);
    this.lists.delete(key);
    this.lists.set(key, list);
    if (!found) {
      // A failed read is not kept.
      list.catch(() => {
        if (this.lists.get(key) === list) this.lists.delete(key);
      });
      if (this.lists.size > MAX_LISTS) this.lists.delete(this.lists.keys().next().value!);
    }
    return list;
  }
}

/** The clone's branches, by name, and their last commits. */
async function branchesOf(run: GitRunner): Promise<Map<string, string>> {
  const out = await run(["for-each-ref", "--format=%(objectname) %(refname:lstrip=2)", "refs/heads"]);
  return new Map(out.split("\n").filter(Boolean).map((line) => {
    const space = line.indexOf(" ");
    return [line.slice(space + 1), line.slice(0, space)];
  }));
}

/** The text, without the frontmatter, of the regular files among `paths`: a symbolic link or a folder is left out. */
export async function readFiles(run: GitRunner, commit: string, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  // <mode> <type> <object> <size>\t<path>\0
  const list = await run(["ls-tree", "-l", "-z", "--full-tree", commit, "--", ...paths]);
  for (const line of list.split("\0")) {
    const tab = line.indexOf("\t");
    const path = line.slice(tab + 1);
    const [mode, , object, size] = line.slice(0, tab).split(/ +/);
    if (tab < 0 || !paths.includes(path) || !mode?.startsWith("100") || !object) continue;
    if (Number(size) > MAX_PAGE) throw new HubError(413, `${path} is larger than ${MAX_PAGE / 1024 / 1024} MB`);
    out.set(path, frontmatter(await run(["show", object])).body);
  }
  return out;
}

/** As in Melaio, any status other than draft reads as approved. */
export const statusOf = (s: Spec): SpecRow["status"] => (s.status.toLowerCase() === "draft" ? "draft" : "approved");

async function readList(run: GitRunner, commit: string): Promise<CommitList> {
  const [set, folder] = await Promise.all([
    readSpecs(run, commit, SPECS_DIR),
    run(["ls-tree", "-d", "--name-only", commit, SPECS_DIR]),
  ]);
  const counts = new Map<string, { done: number; total: number }>();
  for (const s of set.stories) {
    const n = counts.get(s.folder) ?? { done: 0, total: 0 };
    n.total += 1;
    if (s.status === "done") n.done += 1;
    counts.set(s.folder, n);
  }
  return {
    folder: folder !== "",
    specs: set.specs.map((s) => ({
      path: s.path,
      id: s.id,
      title: s.title,
      status: statusOf(s),
      archived: s.archived,
      ...(counts.get(s.path) ?? { done: 0, total: 0 }),
    })),
    problems: set.problems,
    set,
  };
}
