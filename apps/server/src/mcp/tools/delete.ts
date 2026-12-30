// The MCP tools that delete (US-H4.6), through the code the HTTP routes use: a notebook or guide goes to the trash with
// its secrets, audience and slug, and a person restores it on SCR-WORKSPACE-TRASH. Each needs the version the AI read.
import { z } from "zod";
import type { EnvSetup } from "../../auth/envsetup";
import { trashGuide, type GuideTrashDeps } from "../../routes/guides";
import { publicItem, type HubStore } from "../../storage/store";
import { tool, type Tool } from "../tools";

export interface DeleteDeps extends GuideTrashDeps { store: HubStore; envSetup: EnvSetup }

const TRASH = "to the trash, where an editor can restore it until purgeAt";
const STALE = "when it has changed since, nothing is deleted and the error has the current version: read it again first";

export function deleteTools({ store, envSetup, ...deps }: DeleteDeps): Tool[] {
  return [
    tool({
      name: "delete_notebook",
      description: `Moves a request, flow or env notebook ${TRASH} (API-NOTEBOOK-DELETE). Needs the version from read_notebook; ${STALE}.`,
      apiId: "API-NOTEBOOK-DELETE",
      input: {
        collection: z.string().describe("The collection's name, from list_collections"),
        file: z.string().describe("The notebook's path in the collection, e.g. auth/login.json"),
        version: z.string().min(1).describe("The version read_notebook gave"),
      },
      target: (a) => `${a.collection}/${a.file}`,
      handler: async (a, { ws, principal }) => {
        // HUB_ENV_SETUP_ROLE, as on the route.
        await envSetup.checkNotebook({ principal }, ws, a.collection, a.file);
        const item = await store.trashNotebook(ws, a.collection, a.file, { ifMatch: a.version, user: principal.user.id });
        // As on the route: a delete never fails because the index did.
        await deps.search.notebook(ws, a.collection, item.name).catch(() => undefined);
        return publicItem(item);
      },
    }),
    tool({
      name: "delete_guide",
      description: `Moves a guide ${TRASH} (API-GUIDE-DELETE). Needs the version from read_guide; ${STALE}.`,
      apiId: "API-GUIDE-DELETE",
      input: {
        path: z.string().describe("The guide's path from guide_tree, e.g. getting-started/install"),
        version: z.string().min(1).describe("The version read_guide gave"),
      },
      target: (a) => a.path,
      handler: async (a, { ws, principal }) => {
        const id = await trashGuide(deps, ws, a.path, { ifMatch: a.version, user: principal.user.id });
        return publicItem((await store.trashEntry(id))!);
      },
    }),
  ];
}
