// US-H11.6: what a pull request changes in the specs (API-SPECPULL-GET): the specs, stories and criteria of its last commit
// compared with those of the merge base, and the raw diff of the files under specs/. Both are read from the hub's clone.
import { readSpecs, type AC, type GitRunner, type Spec, type Story } from "@beepost-hub/specs";
import { HubError } from "../storage/errors";
import { readFiles, SPECS_DIR, statusOf } from "./lists";

/** What runGit keeps of an output: a diff this long was cut. */
const MAX_DIFF = 8 * 1024 * 1024;

export type Mark = "added" | "changed" | "removed";
/** AC2: `before` is the old text of a reworded criterion; ticked and unticked: its box alone changed. */
export interface CriterionChange { id: string; text: string; done: boolean; change: Mark | "ticked" | "unticked" | null; before: string | null }
/** A change of null: the same as at the merge base. */
export interface StoryChange {
  id: string;
  title: string;
  path: string;
  status: string;
  change: Mark | null;
  /** Markdown without the frontmatter, the old one of a removed file; empty when the file is the same. */
  body: string;
  ac: CriterionChange[];
}
export interface SpecChange {
  path: string;
  id: string;
  title: string;
  status: "draft" | "approved";
  change: Mark;
  /** Of its spec.md, as a story's. */
  body: string;
  stories: StoryChange[];
}
export interface SpecChanges {
  specs: SpecChange[];
  /** AC3: every file under specs/ that differs; a renamed one is there under both names. */
  files: { path: string; diff: string }[];
  /** How many other files differ. */
  outside: number;
}

interface Pair<T> { was?: T; now?: T }

/** Pairs what is the same thing on both sides, by the first of `keys` that matches; what is gone comes after what it followed. */
function pairs<T>(before: T[], after: T[], keys: ((item: T) => string)[]): Pair<T>[] {
  const out: Pair<T>[] = after.map((now) => ({ now }));
  const left = new Set(before);
  for (const key of keys) {
    const byKey = new Map([...left].reverse().map((was) => [key(was), was]));
    for (const pair of out) {
      const was = pair.was ? undefined : byKey.get(key(pair.now!));
      if (!was || !key(was) || !left.delete(was)) continue;
      pair.was = was;
    }
  }
  before.forEach((was, i) => {
    if (left.has(was)) out.splice(i ? out.findIndex((p) => p.was === before[i - 1]) + 1 : 0, 0, { was });
  });
  return out;
}

function criterionChange({ was, now }: Pair<AC>): CriterionChange {
  const { uc, id, text, done } = (now ?? was)!;
  const reworded = !!was && !!now && was.text !== now.text;
  const box = !was || !now || was.done === now.done ? null : now.done ? "ticked" : "unticked";
  return { id: criterionId({ uc, id }), text, done, change: !was ? "added" : !now ? "removed" : reworded ? "changed" : box, before: reworded ? was.text : null };
}
/** A slice quotes the criteria of several use cases, whose ids repeat. */
const criterionId = (a: Pick<AC, "uc" | "id">): string => (a.uc ? `${a.uc}/${a.id}` : a.id);

/** AC1–AC3: from commit `base`, the merge base, to commit `head`. */
export async function changesBetween(run: GitRunner, base: string, head: string): Promise<SpecChanges> {
  const diff = ["diff", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv"];
  const [before, after, names, patch] = await Promise.all([
    readSpecs(run, base, SPECS_DIR),
    readSpecs(run, head, SPECS_DIR),
    run([...diff, "--name-only", "-z", base, head]),
    run([...diff, base, head, "--", SPECS_DIR]),
  ]);
  if (Buffer.byteLength(patch) >= MAX_DIFF) throw new HubError(413, `this pull request changes more than ${MAX_DIFF / 1024 / 1024} MB under ${SPECS_DIR}/`);
  const all = names.split("\0").filter(Boolean);
  const paths = all.filter((p) => p.startsWith(`${SPECS_DIR}/`));
  // Every line of a file's content has a mark before it, so only a header starts like this; git lists both in one order.
  const patches = patch.split(/(?<=^|\n)(?=diff --git )/);
  const changed = new Set(paths);

  const stories = pairs(before.stories, after.stories, [(s) => s.path, (s) => s.id]).map(({ was, now }) => {
    const ac = pairs(was?.ac ?? [], now?.ac ?? [], [criterionId]).map(criterionChange);
    const same = was && now && was.path === now.path && !changed.has(now.path) && ac.every((a) => a.change === null);
    return { was, now, ac, change: markOf(was, now, !same) };
  });
  const specs = pairs(before.specs, after.specs, [(s) => s.path, (s) => s.id]).flatMap(({ was, now }) => {
    const own = stories.filter((s) => (s.now ? s.now.folder === now?.path : s.was!.folder === was?.path));
    const touched = was?.path !== now?.path || own.some((s) => s.change) || paths.some((p) => p.startsWith(`${(now ?? was)!.path}/`));
    const change = markOf(was, now, touched);
    return change ? [{ was, now, change, own }] : [];
  });

  // The texts of the files that differ: the new ones, and the old ones of what is gone.
  const shown: Pair<{ file: string }>[] = specs.flatMap((s) => [
    { was: s.was, now: s.now },
    ...s.own.map(({ was, now }) => ({ was: was && { file: was.path }, now: now && { file: now.path } })),
  ]);
  const wanted = (files: (string | undefined)[]) => files.filter((f): f is string => !!f && changed.has(f));
  const [newTexts, oldTexts] = await Promise.all([
    readFiles(run, head, wanted(shown.map((s) => s.now?.file))),
    readFiles(run, base, wanted(shown.map((s) => (s.now ? undefined : s.was?.file)))),
  ]);
  const bodyOf = (now: string | undefined, was: string | undefined): string => (now === undefined ? oldTexts.get(was ?? "") : newTexts.get(now)) ?? "";

  return {
    specs: specs.map(({ was, now, change, own }) => {
      const s: Spec = (now ?? was)!;
      return {
        path: s.path, id: s.id, title: s.title, status: statusOf(s), change, body: bodyOf(now?.file, was?.file),
        stories: own.map((o) => {
          const story: Story = (o.now ?? o.was)!;
          return { id: story.id, title: story.title, path: story.path, status: story.status, change: o.change, body: bodyOf(o.now?.path, o.was?.path), ac: o.ac };
        }),
      };
    }),
    files: paths.map((path, i) => ({ path, diff: patches[i] ?? "" })),
    outside: all.length - paths.length,
  };
}

const markOf = (was: unknown, now: unknown, differs: boolean): Mark | null => (!was ? "added" : !now ? "removed" : differs ? "changed" : null);
