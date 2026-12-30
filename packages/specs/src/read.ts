import { posix } from "node:path";
import { MAX_FILE, Tree } from "./git";
import { badRefs, compareNatural, criteria, firstParagraph, frontmatter, heading, list, parseUseCase, sliceCriteria, str, type Frontmatter, type UseCase } from "./text";
import type { GitRunner, Problem, Spec, SpecSet, Story } from "./types";

const STATUSES = ["todo", "doing", "review", "done", "blocked", "built"];
const ITEM_KINDS = ["slice", "bug", "task"];
const DOMAIN_DIR = "docs/domain";
/** Folders below the specs dir. */
const MAX_DEPTH = 5;
/** reports/ holds what was written when a story was done, not stories. */
const SKIP_DIRS = new Set(["node_modules", "vendor", "dist", "build", "bin", "target", "reports"]);
/** A Markdown inline link or image: [text](target), ![alt](target). */
const MD_LINK = /\]\(([^)\t\n\f\r ]+)\)/g;

const NO_ID = "frontmatter has no id";

const isStoryFile = (name: string): boolean => /^US-.+\.md$/i.test(name);
/** A slice, bug or task: P145.2-<slug>.md. Whether it is one is its `kind:`'s to say. */
const isItemFile = (name: string): boolean => /^[A-Za-z][A-Za-z0-9]*\.\d+-.+\.md$/i.test(name);

/** A story with the parts of its frontmatter that are only checked. */
interface StoryFile {
  story: Story;
  design: string[];
  slice: string[];
}

/**
 * Reads the specs and stories under `dir` (for example "specs") of the repository `run` runs git in, as they are at
 * `rev`, by the same rules as Melaio's internal/specs. Rejects when `rev` is not a commit; what is wrong in a file is
 * in `problems`, and every other file is still read.
 */
export async function readSpecs(run: GitRunner, rev: string, dir: string): Promise<SpecSet> {
  const tree = await Tree.open(run, rev);
  const root = dir.replace(/^\/+|\/+$/g, "");
  const problems: Problem[] = [];
  const specs = new Map<string, Spec>();
  /** The statuses that free a spec's dependents, for the specs that say so. */
  const satisfiedBy = new Map<string, string[]>();
  const files: StoryFile[] = [];

  const paths = specFiles(tree, root);
  const texts = await tree.read(paths);
  for (const path of paths) {
    const text = texts.get(path);
    if (text === undefined) {
      problems.push({ file: path, reason: `larger than ${MAX_FILE / 1024 / 1024} MB, not read` });
      continue;
    }
    const doc = frontmatter(text);
    const archived = path.startsWith(`${root}/_archive/`);
    const name = posix.basename(path);
    if (name === "spec.md" || name === "README.md") {
      if (name === "README.md" && doc.meta.size === 0) continue; // a plain README describes nothing
      const spec = readSpec(tree, path, doc, archived);
      specs.set(spec.path, spec);
      satisfiedBy.set(spec.path, list(doc.meta.get("satisfied_by")).filter((s) => STATUSES.includes(s)));
    } else {
      if (isItemFile(name) && !str(doc.meta.get("kind"))) continue; // a document only named like an item
      const read = readStory(tree, path, doc, archived);
      if (typeof read === "string") {
        problems.push({ file: path, reason: read });
        if (read === NO_ID) problems.push(...textProblems(tree, path, doc));
        continue;
      }
      files.push(read);
    }
    problems.push(...textProblems(tree, path, doc));
    for (const l of badRefs(doc.lines)) problems.push({ file: path, reason: `refs line ${JSON.stringify(l)} is not {kind: file, path: …}` });
  }

  problems.push(...(await designProblems(tree, files)), ...(await fillSlices(tree, files)));
  for (const { story } of files) {
    if (specs.has(story.folder)) continue;
    specs.set(story.folder, {
      path: story.folder, file: "", id: "", title: posix.basename(story.folder), status: "", goal: "",
      design: designOf(tree, story.folder), archived: story.archived,
    });
  }
  const ordered = orderStories(files.map((f) => f.story), satisfiedBy);
  return {
    commit: tree.commit,
    specs: [...specs.values()].sort((a, b) => compareNatural(a.path, b.path)),
    stories: ordered.stories,
    problems: [...problems, ...ordered.problems],
  };
}

/** The spec and story files under `root`, sorted. A README.md counts only in a folder without a spec.md. */
function specFiles(tree: Tree, root: string): string[] {
  return [...tree.paths()].filter((path) => {
    if (!path.startsWith(`${root}/`)) return false;
    const folders = path.slice(root.length + 1).split("/");
    const name = folders.pop() ?? "";
    if (folders.length > MAX_DEPTH || folders.some((d) => d.startsWith(".") || SKIP_DIRS.has(d))) return false;
    if (name === "README.md") return !tree.isFile(`${posix.dirname(path)}/spec.md`);
    return name === "spec.md" || isStoryFile(name) || isItemFile(name);
  }).sort();
}

const designOf = (tree: Tree, folder: string): string => (tree.isFile(`${folder}/design.md`) ? `${folder}/design.md` : "");

function readSpec(tree: Tree, file: string, { meta, body }: Frontmatter, archived: boolean): Spec {
  const path = posix.dirname(file);
  return {
    path, file, archived,
    id: str(meta.get("id")),
    title: str(meta.get("title")) || heading(body) || posix.basename(path),
    status: str(meta.get("status")),
    goal: firstParagraph(body),
    design: designOf(tree, path),
  };
}

/** The story, or why the file is not one. */
function readStory(tree: Tree, path: string, { meta, body, ok }: Frontmatter, archived: boolean): StoryFile | string {
  const kind = isItemFile(posix.basename(path)) ? str(meta.get("kind")).toLowerCase() : "";
  if (kind && !ITEM_KINDS.includes(kind)) return `unknown kind ${JSON.stringify(kind)}: use ${ITEM_KINDS.join(", ")}`;
  if (!ok) return "no frontmatter (--- id: … ---)";
  const id = str(meta.get("id"));
  if (!id) return NO_ID;
  const folder = posix.dirname(path);
  const report = `${folder}/reports/${id}.md`;
  const ac = kind === "slice" ? sliceCriteria(body) : criteria(body);
  return {
    story: {
      id, path, folder, kind, ac, archived,
      title: str(meta.get("title")) || heading(body),
      status: str(meta.get("status")).toLowerCase() || "todo",
      fr: str(meta.get("fr")),
      persona: str(meta.get("persona")),
      priority: str(meta.get("priority")),
      note: str(meta.get("note")),
      after: list(meta.get("after")),
      acDone: ac.filter((a) => a.done).length,
      report: tree.isFile(report) ? report : "",
    },
    design: list(meta.get("design")),
    slice: kind === "slice" ? list(meta.get("slice")) : [],
  };
}

/** The keys written twice and the links to nothing. */
function textProblems(tree: Tree, file: string, { body, twice }: Frontmatter): Problem[] {
  const reasons = twice.map((k) => `frontmatter key ${JSON.stringify(k)} written twice; the first one counts`);
  for (const [, link] of body.matchAll(MD_LINK)) {
    const target = link.replace(/[#?].*$/s, "");
    if (!target || target.includes("://") || /^(\/|melaio:|mailto:)/.test(target)) continue;
    const path = posix.join(posix.dirname(file), target).replace(/\/$/, "");
    if (!tree.exists(path)) reasons.push(`link ${link} is broken`);
  }
  return reasons.map((reason) => ({ file, reason }));
}

/** The design frames (`design: [<design id>/<frame id>]`) that are not there. */
async function designProblems(tree: Tree, files: StoryFile[]): Promise<Problem[]> {
  const refs = files.flatMap(({ story, design }) => design.map((ref) => {
    const m = /^([^./\\][^/\\]*)\/([^/\\]+)$/.exec(ref.trim());
    return { file: story.path, ref: JSON.stringify(ref), path: m ? `design/${m[1]}.bee.json` : "", frame: m?.[2] ?? "" };
  }));
  const texts = await tree.read(refs.map((r) => r.path));
  const problems: Problem[] = [];
  for (const { file, ref, path, frame } of refs) {
    const wrong = (why: string) => problems.push({ file, reason: `design ${ref}${why}` });
    if (!path) {
      wrong(" is not <design id>/<frame id>");
    } else if (!tree.isFile(path)) {
      wrong(`: ${path} does not exist`);
    } else {
      const text = texts.get(path);
      const frames = text === undefined ? "it is too large" : frameIds(text);
      if (typeof frames === "string") wrong(`: ${path} can't be read (${frames})`);
      else if (!frames.includes(frame)) wrong(`: ${path} has no frame ${JSON.stringify(frame)}`);
    }
  }
  return problems;
}

/** The ids of a design's frames, or why it can't be read. */
function frameIds(text: string): unknown[] | string {
  try {
    const design = JSON.parse(text) as { frames?: { id?: unknown }[] | null } | null;
    return (design?.frames ?? []).map((f) => f?.id);
  } catch (e) {
    return (e as Error).message;
  }
}

/** Gives the slices' criteria the words of the use cases they quote; the problems are the addresses no use case has. */
async function fillSlices(tree: Tree, files: StoryFile[]): Promise<Problem[]> {
  const slices = files.filter((f) => f.story.kind === "slice");
  if (slices.length === 0) return [];
  const paths = [...tree.paths()]
    .filter((p) => posix.dirname(p) === DOMAIN_DIR && /^UC-.*\.md$/.test(posix.basename(p)))
    .sort();
  const cases = new Map<string, UseCase>();
  for (const text of (await tree.read(paths)).values()) {
    const uc = parseUseCase(text);
    if (!cases.has(uc.id)) cases.set(uc.id, uc);
  }
  return slices.flatMap(({ story, slice }) => {
    const unknown = new Set<string>();
    for (const ref of slice) {
      const [id, part] = ref.split(/:(.*)/s);
      const uc = cases.get(id);
      if (!uc) unknown.add(id);
      else if (part !== undefined && !uc.parts.has(part)) unknown.add(ref);
    }
    for (const a of story.ac) {
      const uc = cases.get(a.uc ?? "");
      const text = uc?.criteria.get(a.id);
      if (text !== undefined) a.text = text;
      else unknown.add(uc ? `${a.uc}/${a.id}` : a.uc ?? "");
    }
    return [...unknown].map((ref) => ({ file: story.path, reason: `item.ref.unknown: ${ref} is not in ${DOMAIN_DIR}/` }));
  });
}

/** Puts the stories after their dependencies, ties by id, and reports what is wrong between them. */
function orderStories(all: Story[], satisfiedBy: Map<string, string[]>): { stories: Story[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const byId = new Map<string, Story>();
  for (const s of all) {
    const same = byId.get(s.id);
    if (same) {
      problems.push({ file: s.path, reason: `duplicate id ${s.id} (also ${same.path})` });
      continue;
    }
    byId.set(s.id, s);
    if (!STATUSES.includes(s.status)) problems.push({ file: s.path, reason: `unknown status ${JSON.stringify(s.status)}` });
  }

  const stories: Story[] = [];
  const state = new Map<Story, "visiting" | "visited">();
  const visit = (s: Story): void => {
    if (state.get(s) === "visited") return;
    if (state.get(s) === "visiting") {
      problems.push({ file: "", reason: `dependency cycle through ${s.id}` });
      return;
    }
    state.set(s, "visiting");
    for (const id of [...s.after].sort(compareNatural)) {
      const dep = byId.get(id);
      if (dep) visit(dep);
      else problems.push({ file: s.path, reason: `after ${id}, which does not exist` });
    }
    state.set(s, "visited");
    stories.push(s);
  };
  for (const s of [...all].sort((a, b) => compareNatural(a.id, b.id))) visit(s);

  for (const s of stories) {
    const own = satisfiedBy.get(s.folder) ?? [];
    const finished = own.length > 0 ? own : ["done"];
    for (const id of s.after) {
      const dep = byId.get(id);
      if (dep?.archived && !finished.includes(dep.status)) {
        problems.push({ file: "", reason: `${s.id} after ${id}, which is archived and not done` });
      }
    }
  }
  return { stories, problems };
}
