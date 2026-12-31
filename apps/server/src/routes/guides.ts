// Guide endpoints (US-H2.1). A guide's path in its workspace's guides is the URL's tail (`*`), without `.md`; the
// access check (auth/roles.ts) answers a non-member 404 and a viewer's save 403 (AC5, AC6).
import type { FastifyPluginAsync } from "fastify";
import { principalOf, sightOf } from "../auth/hook";
import type { Publish } from "../auth/publish";
import type { Principal } from "../auth/service";
import { DEFAULT_ASSET_MAX_MB } from "../config";
import { pagesUnder, type AudienceStore } from "../storage/audience";
import type { FolderEditors } from "../storage/editors";
import { HubError } from "../storage/errors";
import type { SearchService } from "../search";
import { assetFolderOf, guidePath, pagesOf, type GuideStore, type MoveSettings } from "../storage/guides";
import type { SlugStore } from "../storage/slugs";
import { tagOf, type TrashEntry } from "../storage/store";

type At = { ws: string };
type AtPath = At & { "*": string };

const etag = (version: string) => `"${version}"`;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** US-H7.2: the kind a move or a delete names, for a page and a folder of the same name; undefined: the page first. */
function kindIn(value: unknown): "page" | "folder" | undefined {
  if (value === undefined || value === "page" || value === "folder") return value;
  throw new HubError(400, "kind is page or folder");
}

/** A page's path after a move of `from` to `to` (a page, or a folder and what it holds); undefined when it didn't move. */
const movedPath = (path: string, from: string, to: string, kind: "page" | "folder"): string | undefined =>
  kind === "page" ? (path === from ? to : undefined) : path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : undefined;

/** US-H4.6: what deleting a guide to the trash and restoring it work on. */
export interface GuideTrashDeps { guides: GuideStore; search: SearchService; audiences: AudienceStore; slugs?: SlugStore }

/** assetMaxBytes: HUB_ASSET_MAX_MB, the largest file API-GUIDE-ASSET-UPLOAD takes (US-H7.4/AC5). */
type Options = GuideTrashDeps & { publish: Publish; editors: FolderEditors; assetMaxBytes?: number };

/** A page's own slug, then its own audience; when the audience stays, so does the slug. */
const settingsIn = ({ audiences, slugs }: GuideTrashDeps, ws: string): MoveSettings => async (from, to) => {
  await slugs?.movedGuide(ws, from, to, false);
  try {
    await audiences.movedGuide(ws, from, to, false);
  } catch (e) {
    await slugs?.movedGuide(ws, to, from, false);
    throw e;
  }
};

/** US-H4.6/AC1: a guide to the trash, for API-GUIDE-DELETE and the delete_guide tool; the trash item's id. */
export async function trashGuide(deps: GuideTrashDeps, ws: string, path: string, opts: { ifMatch?: string; user?: string; who?: Principal; detach?: boolean }): Promise<string> {
  const { guides, search, slugs } = deps;
  // US-H5.5/AC3: a sibling's public URL may change when this page's is free: its old one redirects.
  const urls = await slugs?.guideUrls(ws);
  const item = await guides.trash(ws, path, opts, settingsIn(deps, ws));
  if (slugs && urls) await slugs.recordGuides(ws, urls);
  // US-H2.5/AC8: a delete never fails because the index did.
  await search.guide(ws, item.path).catch(() => undefined);
  return item.id;
}

/** US-H4.6/AC3: a trashed guide back at its path, or at `to`, for API-TRASH-RESTORE; `who` is the commit's author. */
export async function restoreGuide(deps: GuideTrashDeps, e: TrashEntry, who: Principal, to?: unknown): Promise<TrashEntry> {
  const { guides, search, slugs } = deps;
  const urls = await slugs?.guideUrls(e.workspace);
  const path = await guides.restore(e.workspace, { id: e.id, path: e.name }, to, who, settingsIn(deps, e.workspace));
  if (slugs && urls) await slugs.recordGuides(e.workspace, urls);
  await search.guide(e.workspace, path).catch(() => undefined);
  return { ...e, name: path, path };
}

export const guideRoutes: FastifyPluginAsync<Options> = async (app, { guides, search, audiences, publish, editors, slugs, assetMaxBytes = DEFAULT_ASSET_MAX_MB * 1024 * 1024 }) => {
  // A guide's body is its Markdown text, frontmatter included, written as it is sent.
  app.removeContentTypeParser("text/plain");
  app.addContentTypeParser(["text/markdown", "text/plain"], { parseAs: "string" }, (_req, body, done) => done(null, body));
  const base = "/api/workspaces/:ws/guides";
  const textOf = (body: unknown): string => {
    if (typeof body !== "string") throw new HubError(415, "send the guide as text/markdown");
    return body;
  };

  // API-GUIDE-TREE — the workspace's guides as nested groups and pages (AC1); audiences: the effective audience of each
  // folder and page that isn't members, by path, for the tree's marks (US-H5.2/AC5). US-H5.3/AC2: a group reader gets
  // the pages shared with them and the folders on their path, and the marks of those only. UC-004: editable: false on what
  // a folder's editors close to an editor.
  app.get<{ Params: At }>(base, { config: { apiId: "API-GUIDE-TREE" } }, async (req) => {
    const tree = await audiences.visibleGuides(req.params.ws, await guides.tree(req.params.ws), sightOf(req));
    return { tree: await editors.mark(principalOf(req), req.params.ws, tree), audiences: await audiences.guideMarks(req.params.ws, tree) };
  });

  // API-GUIDE-GET — the page, its version (ETag) and its last editor. US-H5.3/AC3: a page hidden from a group reader
  // answers the 404 of a missing one.
  app.get<{ Params: AtPath }>(`${base}/*`, { config: { apiId: "API-GUIDE-GET" } }, async (req, reply) => {
    const g = await guides.get(req.params.ws, req.params["*"]);
    await audiences.checkGuide(req.params.ws, g.path, sightOf(req));
    return reply.header("etag", etag(g.version)).send(g);
  });

  // API-GUIDE-SAVE — If-Match: the version the edit was made on (409 when it changed); If-None-Match: * creates it.
  // US-H7.7: on a workspace with a git repo it is a commit and a push, answered as `git` (AC1, AC4); a conflict with the
  // remote answers 409 with `conflict: { path, remote, mine, version }` (AC3). H14.4: `git.mount` is the folder of the
  // repository that took it, "" for the root's. UC-004: 403 when the folder's editors leave the caller out;
  // API-GUIDE-CREATE too.
  app.put<{ Params: AtPath }>(`${base}/*`, { config: { apiId: "API-GUIDE-SAVE" } }, async (req, reply) => {
    const g = await guides.save(req.params.ws, req.params["*"], textOf(req.body), {
      ifMatch: first(req.headers["if-match"]),
      ifNoneMatch: first(req.headers["if-none-match"]),
      who: principalOf(req),
    });
    // US-H2.5/AC8: the saved sections are searchable at once; a save never fails because the index did.
    await search.guide(req.params.ws, g.path).catch(() => undefined);
    return reply.code(g.created ? 201 : 200).header("etag", etag(g.version)).send(g);
  });

  // API-GUIDE-CREATE — { kind: page | folder, parent, title }: a new page, or a new folder with its index.md, named by ODF
  // (US-H7.2/AC4); answers the page that was written
  app.post<{ Params: At; Body: Record<string, unknown> | undefined }>(base, { config: { apiId: "API-GUIDE-CREATE" } }, async (req, reply) => {
    const g = await guides.create(req.params.ws, req.body ?? {}, principalOf(req));
    await search.guide(req.params.ws, g.path).catch(() => undefined);
    return reply.code(201).header("etag", etag(g.version)).send(g);
  });

  // API-GUIDE-LINKS — { page, hrefs }: where each link, as written in that page, leads by ODF (US-H7.3/AC5); one that leads
  // to nothing is left out. A group reader is told of the pages they read only, and of no OpenAPI file.
  app.post<{ Params: At; Body: Record<string, unknown> | undefined }>(`${base}/links`, { config: { apiId: "API-GUIDE-LINKS" } }, async (req) => {
    const { ws } = req.params;
    const page = guidePath(req.body?.page);
    const hrefs = req.body?.hrefs;
    if (!Array.isArray(hrefs) || hrefs.length > 1000 || !hrefs.every((h): h is string => typeof h === "string")) {
      throw new HubError(400, "hrefs is a list of at most 1000 links");
    }
    const sight = sightOf(req);
    const reads = async (path: string): Promise<boolean> => {
      try {
        await audiences.checkGuide(ws, path, sight);
        return true;
      } catch (e) {
        if (e instanceof HubError && e.status === 404) return false;
        throw e;
      }
    };
    if (!(await reads(page))) throw new HubError(404, `no guide ${page}`);
    const links = Object.entries(await guides.links(ws, page, hrefs, reads));
    return { links: Object.fromEntries(links.filter(([, l]) => sight.all || l.kind === "page")) };
  });

  // API-GUIDE-DELETE — to the trash, restorable for HUB_TRASH_DAYS; If-Match: the version to delete, 409 when it changed
  // (US-H4.6/AC1). US-H7.2/AC5: an empty folder too (?kind=folder when a page has its name), without If-Match: its own
  // page goes to the trash, 409 when it holds anything else. UC-004: 403 when the folder's editors leave the caller out.
  app.delete<{ Params: AtPath; Querystring: { kind?: string } }>(`${base}/*`, { config: { apiId: "API-GUIDE-DELETE" } }, async (req, reply) => {
    const deps = { guides, search, audiences, slugs };
    const { ws, "*": path } = req.params;
    const who = principalOf(req);
    if ((await guides.kindOf(ws, path, kindIn(req.query.kind))) === "folder") {
      const page = await guides.emptyFolder(ws, path, who);
      if (page) await trashGuide(deps, ws, page.path, { ifMatch: page.version, who });
      await guides.removeFolder(ws, path, who);
    } else {
      await trashGuide(deps, ws, path, { ifMatch: first(req.headers["if-match"]), who });
    }
    return reply.code(204).send();
  });

  // API-GUIDE-MOVE — { from, to, kind? }: renames or moves a page, or a folder and all it holds; their audiences follow
  // (US-H5.2/AC4). A move that would change who reads it needs HUB_PUBLISH_ROLE. H14.6: a page also moves to a folder of
  // another repository; when it can't be removed from its old place, the error says it is at both paths. UC-004: 403 when
  // a folder's editors leave the caller out at either end; a folder's own editors follow it.
  app.post<{ Params: At; Body: Record<string, unknown> | undefined }>("/api/workspaces/:ws/guides/move", { config: { apiId: "API-GUIDE-MOVE" } }, async (req) => {
    const ws = req.params.ws;
    const from = guidePath(req.body?.from);
    const to = guidePath(req.body?.to);
    const type = await guides.kindOf(ws, from, kindIn(req.body?.kind));
    if ((await audiences.moveChanges(ws, { type, path: from }, to)) && !(await publish.can(req, ws))) {
      throw new HubError(403, `moving ${from} there changes who reads it: that needs the ${publish.role} role in ${ws}`);
    }
    // US-H5.5/AC3: the public URLs before the move, so the old ones redirect to the moved pages.
    const urls = slugs ? await slugs.guideUrls(ws) : undefined;
    // US-H2.5/AC8: a move never fails because the index did.
    const reindex = async (paths: string[]) => {
      for (const p of paths) await search.guide(ws, p).catch(() => undefined);
    };
    const moved = await guides.move(ws, from, to, principalOf(req), {
      kind: type,
      before: async (kind) => {
        await audiences.movedGuide(ws, from, to, kind === "folder");
        await slugs?.movedGuide(ws, from, to, kind === "folder");
        if (kind === "folder") await editors.movedFolder(ws, from, to);
      },
      failed: async (kind) => {
        await audiences.movedGuide(ws, to, from, kind === "folder");
        await slugs?.movedGuide(ws, to, from, kind === "folder");
        if (kind === "folder") await editors.movedFolder(ws, to, from);
      },
      copy: () => audiences.copiedGuide(ws, from, to),
      uncopy: () => audiences.copiedGuide(ws, undefined, to),
    }).catch(async (e: unknown) => {
      if (type === "page") await reindex([from, to]);
      throw e;
    });
    if (slugs && urls) await slugs.recordGuides(ws, urls, (p) => movedPath(p, from, to, moved.kind));
    // US-H2.5/AC8: the old sections leave the index and the new ones come in.
    const pairs = moved.kind === "page" ? [[from, to]] : pagesUnder(await guides.tree(ws), to).map((p) => [`${from}${p.slice(to.length)}`, p]);
    await reindex(pairs.flat());
    return moved;
  });

  // US-H7.4: the images and files next to the pages, by their path from the docs root. A new one comes as the body.
  const assets = "/api/workspaces/:ws/guide-assets";
  app.addContentTypeParser(/^(?:image\/[\w.+-]+|application\/(?:pdf|octet-stream))\s*(?:;|$)/i, { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  // API-GUIDE-ASSET — the file with its content type (AC1): png, jpg, jpeg, gif, webp, svg or pdf, else 404; a path or a
  // symbolic link that leads out of the folder answers 400 (AC3). AC4: whoever reads a page in its folder reads it, anyone
  // else gets the 404 of a missing one; an SVG runs no script (CSP sandbox) and no file is sniffed as another type.
  app.get<{ Params: AtPath }>(`${assets}/*`, { config: { apiId: "API-GUIDE-ASSET" } }, async (req, reply) => {
    const { ws } = req.params;
    const asset = await guides.asset(ws, req.params["*"]);
    const tree = await guides.tree(ws);
    const folder = assetFolderOf(tree, asset.path);
    const inFolder = (path: string): boolean => !folder || path.startsWith(`${folder}/`);
    const sight = sightOf(req);
    if (!sight.all && !pagesOf(await audiences.visibleGuides(ws, tree, sight)).some((p) => inFolder(p.path))) {
      throw new HubError(404, `no asset ${asset.path}`);
    }
    // A public folder's files may sit in a shared cache; any other's only in the reader's own (US-H5.4).
    const open = folder !== "" && (await audiences.guideMarks(ws, tree))[folder] === "public";
    reply
      .header("content-type", asset.type)
      .header("etag", etag(asset.version))
      .header("cache-control", `${open ? "public" : "private"}, no-cache`)
      .header("x-content-type-options", "nosniff");
    if (asset.type === "image/svg+xml") reply.header("content-security-policy", "sandbox");
    if (tagOf(first(req.headers["if-none-match"])) === asset.version) return reply.code(304).send();
    return reply.send(asset.bytes);
  });

  // API-GUIDE-ASSET-UPLOAD — ?page=<guide path>&name=<file name>, the file as the body, an image or a PDF of at most
  // HUB_ASSET_MAX_MB (413 beyond): written next to the page where ODF names it, `assets/<name>` (AC5). Answers its path
  // and the link to write in the page. UC-004: 403 when the folder's editors leave the caller out.
  app.post<{ Params: At; Querystring: { page?: string; name?: string } }>(
    assets,
    { bodyLimit: assetMaxBytes, config: { apiId: "API-GUIDE-ASSET-UPLOAD" } },
    async (req, reply) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HubError(400, "send the file as the body, as image/… or application/pdf");
      return reply.code(201).send(await guides.addAsset(req.params.ws, req.query.page, req.query.name, req.body, principalOf(req)));
    },
  );

  // API-GUIDE-ENDPOINTS — the endpoints of the workspace's request notebooks, what an api: link in a guide may name (AC7).
  // US-H5.3/AC4: notebooks are members' only, so a group reader gets none.
  app.get<{ Params: At }>("/api/workspaces/:ws/endpoints", { config: { apiId: "API-GUIDE-ENDPOINTS" } }, async (req) => ({
    endpoints: sightOf(req).all ? await guides.endpoints(req.params.ws) : [],
  }));
};
