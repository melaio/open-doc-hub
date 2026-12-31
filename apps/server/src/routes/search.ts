// US-H2.5: SCR-DOC-SEARCH's two API endpoints. API-SEARCH-QUERY searches only the caller's workspaces (AC7);
// API-SEARCH-REINDEX rebuilds the index for an org admin (AC8).
import type { FastifyPluginAsync } from "fastify";
import { principalOf, sharedWith } from "../auth/hook";
import type { AuthService } from "../auth/service";
import type { SearchService, SharedDocs } from "../search";
import type { AudienceStore } from "../storage/audience";
import type { InsightStore } from "../storage/insights";

export const searchRoutes: FastifyPluginAsync<{ search: SearchService; auth: AuthService; audiences?: AudienceStore; insights?: InsightStore }> = async (app, { search, auth, audiences, insights }) => {
  // API-SEARCH-QUERY — ?q=…&scope=all|guides|api|collections&ws=<workspace>. US-H5.3/AC3: a session also searches the
  // pages and endpoints shared with it (an API token reaches its own workspace only; H13: a shared-only one, what is
  // shared there).
  app.get<{ Querystring: { q?: unknown; scope?: unknown; ws?: unknown } }>("/api/search", { config: { apiId: "API-SEARCH-QUERY" } }, async (req) => {
    const who = principalOf(req);
    const visible = await auth.visibleWorkspaces(who);
    const sharedDocs = async (): Promise<SharedDocs | undefined> => {
      if (!visible || !audiences) return undefined;
      if (!who.token) return audiences.sharedDocs(who.user.id, visible);
      const [own] = [...(await sharedWith(who, auth, audiences))];
      if (own === undefined) return undefined;
      const sight = await audiences.readerSight(who.user.id, own);
      return sight && audiences.docsIn(own, sight);
    };
    const shared = await sharedDocs();
    const answer = await search.answer(visible, req.query, shared);
    // US-H9.3/AC2: a search that found nothing in a workspace the caller reads, as a member or a group reader, is
    // counted; counting never fails a search. H13: not a shared-only token's, which never writes anything (UC-001/RULE-02).
    const ws = typeof req.query.ws === "string" ? req.query.ws.trim() : "";
    if (insights && ws && answer.total === 0 && who.token?.role !== "reader") {
      const count = async () => {
        const reads = !visible || visible.has(ws) || (shared && (await audiences?.readerSight(who.user.id, ws)));
        if (reads) await insights.miss(ws, req.query.q);
      };
      await count().catch(() => undefined);
    }
    return answer;
  });

  // API-SEARCH-REINDEX — the whole index from the hub's files and documents
  app.post("/api/search/reindex", { config: { apiId: "API-SEARCH-REINDEX" } }, async () => ({ indexed: await search.reindex() }));
};
