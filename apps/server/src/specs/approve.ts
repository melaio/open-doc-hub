// US-H11.8: the files of a commit that marks specs approved (API-SPECPULL-APPROVE): each spec's own text with only the value of
// its `status` line changed.
import { frontmatter, readSpecs, type GitRunner } from "@beepost-hub/specs";
import type { NewCommit } from "../forge";
import { HubError } from "../storage/errors";
import { SPECS_DIR, statusOf } from "./lists";

const STATUS = /^(status[ \t]*:[ \t]*(["']?))draft(?=\2[ \t]*(?:[ \t]#.*)?\r?$)/im;

/** The files of the drafts among `folders` at `commit`, approved, and what the specs are called. */
export async function approvedFiles(run: GitRunner, commit: string, folders: Set<string>): Promise<{ files: NewCommit["files"]; names: string[] }> {
  const drafts = (await readSpecs(run, commit, SPECS_DIR)).specs.filter((s) => folders.has(s.path) && s.file && statusOf(s) === "draft");
  const files = await Promise.all(drafts.map(async ({ file }) => {
    const at = `:(literal)${file}`;
    const [mode] = (await run(["ls-tree", "--full-tree", commit, "--", file])).split(" ");
    const last = (await run(["log", "-1", "--format=%H", commit, "--", at])).trim();
    if (!mode?.startsWith("100")) throw new HubError(422, `${file} is not a regular file`);
    return { path: file, mode, content: approvedText(file, await run(["show", `${commit}:${file}`])), last };
  }));
  return { files, names: drafts.map((s) => s.id || s.path) };
}

function approvedText(file: string, text: string): string {
  // git's output was read as UTF-8: writing any other text back would change it.
  if (text.includes("\uFFFD")) throw new HubError(422, `${file} is not UTF-8 text: change its status by hand`);
  const next = text.replace(STATUS, "$1approved");
  // The first such line is the frontmatter's, unless its status is written in a way the pattern doesn't know.
  const [was, now] = [frontmatter(text), frontmatter(next)];
  if (now.meta.get("status") !== "approved" || now.body !== was.body) throw new HubError(422, `the hub can't change the status line of ${file}: change it by hand`);
  return next;
}
