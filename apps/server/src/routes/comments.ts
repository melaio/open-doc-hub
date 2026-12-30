// US-H6.1: comment threads on guide pages, API Reference pages and notebooks. Who may call each: ACCESS in auth/roles.ts;
// who may edit or delete a comment is checked in storage/comments.ts (AC3, AC4), and so is what a group reader reaches: the
// shared threads of the pages shared with one of their groups (US-H6.4).
import type { FastifyPluginAsync } from "fastify";
import { principalOf, sightOf } from "../auth/hook";
import { RateLimit } from "../auth/ratelimit";
import type { AuthService } from "../auth/service";
import { commentTargetOf, type CommentStore } from "../storage/comments";

type At = { ws: string };
type AtComment = At & { id: string };
type AtThread = At & { thread: string };
const bodyOf = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

export const commentRoutes: FastifyPluginAsync<{ comments: CommentStore; auth: AuthService; rateLimit: number }> = async (app, { comments, auth, rateLimit }) => {
  const url = "/api/workspaces/:ws/comments";
  const limit = new RateLimit(rateLimit);

  // AC5: HUB_COMMENT_RATE_LIMIT writes a minute per user, after the access check (auth/hook.ts), which runs first.
  app.addHook("preHandler", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD") return;
    const wait = limit.take(principalOf(req).user.id);
    if (wait) return reply.code(429).header("retry-after", String(wait)).send({ error: `too many comments: try again in ${wait} s` });
  });

  // API-COMMENT-LIST — ?kind=guide&path= | ?kind=apiref&api=[&tag= | &endpoint=] | ?kind=notebook&collection=&file=: the
  // page's threads with their comments, oldest first (AC2), each with its state, "open" or "outdated", and its anchor in
  // the page's current text, null on a whole-page thread (US-H6.2). &resolved=1: the resolved threads too (US-H6.3/AC1).
  // visibility: "members" or "shared"; a group reader gets the shared ones only (US-H6.4/AC3). A comment that mentions
  // someone has mentions: [{ id, name }] with their current names (US-H6.5)
  app.get<{ Params: At; Querystring: Record<string, unknown> }>(url, { config: { apiId: "API-COMMENT-LIST" } }, async (req) => ({
    threads: await comments.list(req.params.ws, commentTargetOf(req.query), sightOf(req), { resolved: req.query.resolved === "1" }),
  }));

  // API-COMMENT-COUNTS — ?kind=guide | ?kind=apiref&api= | ?kind=notebook&collection=: how many open threads each page of
  // that tree has, as { counts: { <page>: n } }: a guide by its path, an endpoint by "METHOD /path" and its API's overview by
  // "", a notebook by its file. A page without one is left out, and so is one whose comments the caller doesn't read (US-H6.6/AC4)
  app.get<{ Params: At; Querystring: Record<string, unknown> }>(`${url}/counts`, { config: { apiId: "API-COMMENT-COUNTS" } }, async (req) => ({
    counts: await comments.counts(req.params.ws, req.query, sightOf(req)),
  }));

  // API-COMMENT-INBOX — ?state=open|outdated|orphaned|resolved (default: every thread but resolved), &mine=1 (threads
  // the caller started, replied to or is @mentioned in), &offset= (US-H6.7/AC1): the workspace's threads sight may read,
  // newest activity first, 50 a page, each with its page's title, its anchor's quote and its last comment (AC2); target null
  // and all its comments for an orphaned thread, whose page is gone. A group reader's holds the shared threads of the pages
  // shared with them only (AC3).
  app.get<{ Params: At; Querystring: Record<string, unknown> }>(`${url}/inbox`, { config: { apiId: "API-COMMENT-INBOX" } }, async (req) =>
    comments.inbox(req.params.ws, req.query, sightOf(req), principalOf(req).user.id));

  // API-COMMENT-CREATE — { target: { kind, … as above }, text } opens a thread; { thread, text } replies in one (AC1).
  // With anchor: { quote, prefix, suffix, offset [, cell: a notebook's doc cell] } the thread is about that passage; 400
  // when the quote isn't in the page's plain text (US-H6.2). visibility: "members" (default) or "shared", on a new thread; a
  // group reader's is always shared (US-H6.4/AC3)
  app.post<{ Params: At }>(url, { config: { apiId: "API-COMMENT-CREATE" } }, async (req, reply) =>
    reply.code(201).send(await comments.create(req.params.ws, bodyOf(req.body), principalOf(req).user, sightOf(req))));

  // API-MENTION-SUGGEST — ?thread= for a reply, or the page as in API-COMMENT-LIST with &visibility= for a new thread; &q=:
  // the users who may read that thread and whose name or email starts with q, by name, at most 10, as { id, name, email }
  // (no email for a group reader). A comment mentions one as `@[<id>]` (US-H6.5/AC1)
  app.get<{ Params: At; Querystring: Record<string, unknown> }>("/api/workspaces/:ws/mentions", { config: { apiId: "API-MENTION-SUGGEST" } }, async (req) => ({
    users: await comments.suggest(req.params.ws, req.query, principalOf(req).user.id, sightOf(req)),
  }));

  // API-COMMENT-UPDATE — { text }: the author's own comment only (AC3)
  app.patch<{ Params: AtComment }>(`${url}/:id`, { config: { apiId: "API-COMMENT-UPDATE" } }, async (req) =>
    comments.update(req.params.ws, req.params.id, bodyOf(req.body).text, principalOf(req).user, sightOf(req)));

  // API-COMMENT-RESOLVE — { resolved: true } resolves the thread, false reopens it: anyone who may comment (US-H6.3/AC1)
  app.patch<{ Params: AtThread }>(`${url}/threads/:thread`, { config: { apiId: "API-COMMENT-RESOLVE" } }, async (req) =>
    comments.resolve(req.params.ws, req.params.thread, bodyOf(req.body).resolved, principalOf(req).user, sightOf(req)));

  // API-COMMENT-DELETE — the author, a workspace owner or an org admin (owner everywhere, AuthService.roleIn) (AC4)
  app.delete<{ Params: AtComment }>(`${url}/:id`, { config: { apiId: "API-COMMENT-DELETE" } }, async (req, reply) => {
    const who = principalOf(req);
    const moderator = (await auth.roleIn(who, req.params.ws)) === "owner";
    await comments.remove(req.params.ws, req.params.id, { id: who.user.id, moderator }, sightOf(req));
    return reply.code(204).send();
  });
};
