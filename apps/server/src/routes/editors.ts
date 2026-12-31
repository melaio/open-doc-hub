// UC-004: who edits a guide folder. Who may call each: ACCESS in auth/roles.ts. Beside /guides, as /guide-assets is: under it
// the URL would hide a guide named `editors`.
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { FolderEditors } from "../storage/editors";

type At = { Params: { ws: string }; Querystring: { folder?: unknown } };

export const editorRoutes: FastifyPluginAsync<{ editors: FolderEditors }> = async (app, { editors }) => {
  const url = "/api/workspaces/:ws/guide-editors";

  // API-FOLDER-EDITORS-GET — ?folder=: the folder's own groups, the effective ones and the folder they come from
  app.get<At>(url, { config: { apiId: "API-FOLDER-EDITORS-GET" } }, async (req) => editors.get(req.params.ws, req.query.folder));

  // API-FOLDER-EDITORS-SET — ?folder=, { groups: [group ids] | null }: null removes the folder's limit
  app.put<At & { Body: { groups?: unknown } | undefined }>(url, { config: { apiId: "API-FOLDER-EDITORS-SET" } }, async (req) =>
    editors.set(req.params.ws, req.query.folder, req.body?.groups, principalOf(req).user.id));
};
