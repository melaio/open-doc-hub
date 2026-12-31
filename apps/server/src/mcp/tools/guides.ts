// The MCP tools that write docs (US-H4.3): guides and the doc (Markdown) cells of notebooks, through the stores the HTTP
// routes use. Each save carries the version the AI read, records the token's user and is searchable at once (AC4).
import { editDoc, readNotebook } from "@beepost-hub/format";
import { z } from "zod";
import type { EnvSetup } from "../../auth/envsetup";
import type { SearchService } from "../../search";
import { HubError } from "../../storage/errors";
import { versionOf } from "../../storage/files";
import type { GuideStore } from "../../storage/guides";
import { tagOf, type HubStore } from "../../storage/store";
import { tool, type Tool } from "../tools";

export interface GuideDeps { store: HubStore; guides: GuideStore; search: SearchService; envSetup: EnvSetup }

const TEXT = z.string().describe("The whole Markdown file; it starts with a frontmatter that has a title: ---, title: …, an optional order: <number>, ---");

/**
 * AC3: the notebook's text with doc cell `at` replaced. editDoc swaps the first string equal to the cell's, and rewrites
 * the whole file when there is none as JSON.stringify writes it; both would change other bytes, so they are refused.
 */
function withDoc(text: string, at: number, before: string, markdown: string): string {
  const out = editDoc(text, at, () => markdown);
  const inPlace = text.includes(JSON.stringify(before)) && readNotebook(JSON.parse(out)).cells[at]?.text === markdown;
  if (!inPlace) {
    throw new HubError(422, `cell ${at} can't be replaced without changing the rest of the file: its text is escaped in an unusual way, or the same text comes earlier in the file`);
  }
  return out;
}

export function guideTools({ store, guides, search, envSetup }: GuideDeps): Tool[] {
  return [
    tool({
      name: "create_guide",
      description: "Writes a new Markdown guide (API-GUIDE-SAVE). Its folders are the groups of guide_tree, made when missing. In a workspace with git repositories it is committed and pushed: git.mount in the answer is the folder of the repository that took it (\"\" for the one at the root), git.pushed whether it is there yet. Fails with \"already exists\" when the path is taken: use update_guide then.",
      apiId: "API-GUIDE-SAVE",
      input: { path: z.string().describe("The new guide's path, group first, e.g. getting-started/install"), text: TEXT },
      target: (a) => a.path,
      handler: async (a, { ws, principal }) => {
        const g = await guides.save(ws, a.path, a.text, { ifNoneMatch: "*", user: principal.user.id });
        // As on the route: a save never fails because the index did.
        await search.guide(ws, g.path).catch(() => undefined);
        return g;
      },
    }),
    tool({
      name: "update_guide",
      description: "Replaces a guide's whole Markdown file (API-GUIDE-SAVE). Needs the version from read_guide; when the guide has changed since, nothing is written and the error has the current version: read the guide again first. The answer's git is as for create_guide.",
      apiId: "API-GUIDE-SAVE",
      input: {
        path: z.string().describe("The guide's path from guide_tree, e.g. getting-started/install"),
        version: z.string().min(1).describe("The version read_guide gave"),
        text: TEXT,
      },
      target: (a) => a.path,
      handler: async (a, { ws, principal }) => {
        const g = await guides.save(ws, a.path, a.text, { ifMatch: a.version, user: principal.user.id });
        await search.guide(ws, g.path).catch(() => undefined);
        return g;
      },
    }),
    tool({
      name: "edit_notebook_doc",
      description: "Replaces the Markdown of one doc cell of a notebook and leaves the rest of the file as it is (API-NOTEBOOK-SAVE). Needs the version from read_notebook; when the notebook has changed since, nothing is written and the error has the current version.",
      apiId: "API-NOTEBOOK-SAVE",
      input: {
        collection: z.string().describe("The collection's name, from list_collections"),
        file: z.string().describe("The notebook's path in the collection, e.g. auth/login.json"),
        version: z.string().min(1).describe("The version read_notebook gave"),
        cell: z.number().int().min(0).describe("The cell's index in read_notebook's notebook.cells, from 0; its kind must be markdown"),
        markdown: z.string().describe("The cell's new Markdown, all of it"),
      },
      target: (a) => `${a.collection}/${a.file}`,
      handler: async (a, { ws, principal }) => {
        // HUB_ENV_SETUP_ROLE, as on the route.
        await envSetup.checkNotebook({ principal }, ws, a.collection, a.file);
        const nb = await store.getNotebook(ws, a.collection, a.file);
        // Before the cell is looked up: in a changed notebook the index may name another one. The save checks it again.
        if (nb.version !== tagOf(a.version)) throw new HubError(409, `${nb.file} has changed since version ${a.version}`, { version: nb.version });
        const cell = nb.notebook.cells[a.cell];
        if (cell?.kind !== "markdown") {
          const docs = nb.notebook.cells.flatMap((c, i) => (c.kind === "markdown" ? [i] : []));
          throw new HubError(422, `cell ${a.cell} is not a doc cell; the doc cells of ${nb.file}: ${docs.join(", ") || "none"}`);
        }
        const { bytes, version } = await store.exportNotebook(ws, a.collection, a.file);
        // Reads empty an env's secret values; saving that text over a file that still holds them would lose them.
        if (versionOf(bytes) !== version) {
          throw new HubError(422, `${nb.file} holds secret values in the file itself: set one of its secrets on the hub first, which moves them to the secret store`);
        }
        const text = withDoc(bytes.toString("utf8"), a.cell, cell.text ?? "", a.markdown);
        const saved = await store.saveNotebook(ws, a.collection, a.file, Buffer.from(text), a.version, principal.user.id);
        await search.notebook(ws, a.collection, saved.file).catch(() => undefined);
        return saved;
      },
    }),
  ];
}
