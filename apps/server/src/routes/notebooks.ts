// Notebook endpoints (US-H1.2/AC2-AC7). A notebook's path inside its collection is the URL's tail (`*`).
import multipart from "@fastify/multipart";
import type { FastifyPluginAsync } from "fastify";
import { isEnvBytes, type EnvSetup } from "../auth/envsetup";
import { principalOf } from "../auth/hook";
import { HubError } from "../storage/errors";
import type { SearchService } from "../search";
import type { HubStore } from "../storage/store";

type At = { ws: string; col: string };
type AtFile = At & { "*": string };

const etag = (version: string) => `"${version}"`;

export const notebookRoutes: FastifyPluginAsync<{ store: HubStore; search: SearchService; envSetup: EnvSetup }> = async (app, { store, search, envSetup }) => {
  // Notebook bodies stay bytes in this scope: the hub writes exactly what it was sent (AC2, AC4).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(["application/json", "application/octet-stream"], { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  await app.register(multipart, { limits: { fileSize: store.maxBytes, files: 1 } });

  const base = "/api/workspaces/:ws/collections/:col";
  const bytesOf = (body: unknown): Buffer => {
    if (!Buffer.isBuffer(body)) throw new HubError(415, "send the notebook as application/json");
    return body;
  };

  // API-NOTEBOOK-IMPORT — a raw JSON body saved as ?file=<path>, or a multipart file saved under its filename (or ?file=)
  app.post<{ Params: At; Querystring: { file?: string } }>(`${base}/notebooks`, { config: { apiId: "API-NOTEBOOK-IMPORT" } }, async (req, reply) => {
    let file: string | undefined = req.query.file;
    let bytes: Buffer;
    if (req.isMultipart()) {
      const part = await req.file();
      if (!part) throw new HubError(400, "the multipart body has no file");
      bytes = await part.toBuffer();
      file ??= part.filename;
    } else {
      bytes = bytesOf(req.body);
    }
    // HUB_ENV_SETUP_ROLE: importing an environment is setting one up.
    if (isEnvBytes(bytes)) await envSetup.check(req, req.params.ws);
    // US-H1.6/AC2: the importer is the notebook's last editor.
    const nb = await store.importNotebook(req.params.ws, req.params.col, file, bytes, principalOf(req).user.id);
    // US-H2.5/AC8: index the write at once, without letting an index error fail it.
    await search.notebook(req.params.ws, req.params.col, nb.file).catch(() => undefined);
    return reply.code(201).header("etag", etag(nb.version)).send(nb);
  });

  // API-NOTEBOOK-LIST — the collection's notebooks: file, kind, name, version and last editor (US-H1.6/AC2)
  app.get<{ Params: At }>(`${base}/notebooks`, { config: { apiId: "API-NOTEBOOK-LIST" } }, async (req) => ({
    notebooks: await store.listNotebooks(req.params.ws, req.params.col),
  }));

  // API-NOTEBOOK-GET
  app.get<{ Params: AtFile }>(`${base}/notebooks/*`, { config: { apiId: "API-NOTEBOOK-GET" } }, async (req, reply) => {
    const nb = await store.getNotebook(req.params.ws, req.params.col, req.params["*"]);
    return reply.header("etag", etag(nb.version)).send(nb);
  });

  // API-NOTEBOOK-SAVE — If-Match: the version the edit was made on
  app.put<{ Params: AtFile }>(`${base}/notebooks/*`, { config: { apiId: "API-NOTEBOOK-SAVE" } }, async (req, reply) => {
    // HUB_ENV_SETUP_ROLE: an environment, or a notebook about to become one.
    await envSetup.checkNotebook(req, req.params.ws, req.params.col, req.params["*"], bytesOf(req.body));
    const nb = await store.saveNotebook(req.params.ws, req.params.col, req.params["*"], bytesOf(req.body), req.headers["if-match"], principalOf(req).user.id);
    await search.notebook(req.params.ws, req.params.col, nb.file).catch(() => undefined);
    return reply.header("etag", etag(nb.version)).send(nb);
  });

  // API-NOTEBOOK-DELETE — to the trash, restorable for HUB_TRASH_DAYS (US-H4.6/AC2); If-Match, when sent: the version to delete
  app.delete<{ Params: AtFile }>(`${base}/notebooks/*`, { config: { apiId: "API-NOTEBOOK-DELETE" } }, async (req, reply) => {
    await envSetup.checkNotebook(req, req.params.ws, req.params.col, req.params["*"]);
    const item = await store.trashNotebook(req.params.ws, req.params.col, req.params["*"], { ifMatch: req.headers["if-match"], user: principalOf(req).user.id });
    await search.notebook(req.params.ws, req.params.col, item.name).catch(() => undefined);
    return reply.code(204).send();
  });

  // API-NOTEBOOK-EXPORT — the file's exact bytes
  app.get<{ Params: AtFile }>(`${base}/export/*`, { config: { apiId: "API-NOTEBOOK-EXPORT" } }, async (req, reply) => {
    const out = await store.exportNotebook(req.params.ws, req.params.col, req.params["*"]);
    const name = out.file.split("/").pop() ?? out.file;
    return reply
      .header("content-type", "application/json")
      .header("etag", etag(out.version))
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(out.bytes);
  });
};
