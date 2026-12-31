// The one access check (US-H1.3/AC5, AC7): a preHandler reads each route's minimum access from ACCESS (./roles),
// keyed by the route's correlation ID; onRoute refuses a route that has no rule, so none is left open.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ALL, type AudienceStore, type Sight } from "../storage/audience";
import { HubError } from "../storage/errors";
import { ACCESS, rank, SHARED_ONLY, type Access } from "./roles";
import type { AuthService, Principal } from "./service";

declare module "fastify" {
  interface FastifyRequest {
    /** Who sends the request; set by the access check on every non-public route. */
    principal?: Principal;
    /** US-H5.3: what the caller reads in the URL's workspace; set on `reader` routes. */
    sight?: Sight;
  }
}

/** US-H5.3: what the caller of a `reader` route reads: all of it for a member, else what the audiences share. */
export function sightOf(req: FastifyRequest): Sight {
  return req.sight ?? ALL;
}

/**
 * US-H5.3: the workspaces whose audiences share docs with `who`, for the lists that span workspaces. H13: a shared-only
 * token's own workspace at most; none for a member's token, which reaches its workspace by its role.
 */
export async function sharedWith(who: Principal, auth: AuthService, audiences: AudienceStore): Promise<Set<string>> {
  if (who.token && who.token.role !== "reader") return new Set();
  const read = await audiences.readerWorkspaces(who.user.id);
  if (!who.token) return read;
  const own = await auth.tokenWorkspace(who.token);
  return new Set(own !== undefined && read.has(own) ? [own] : []);
}

/** Reads: no CSRF token needed. */
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** Who a check is about: a request, or an MCP tool call's principal (US-H4.3). */
export type Caller = Pick<FastifyRequest, "principal">;

export function principalOf(req: Caller): Principal {
  if (!req.principal) throw new HubError(401, "sign in first");
  return req.principal;
}

export function accessControl(app: FastifyInstance, auth: AuthService, readers?: Pick<AudienceStore, "readerSight">): void {
  app.decorateRequest("principal", undefined);
  app.decorateRequest("sight", undefined);
  // US-H5.3: a group reader signs in with a session; a member's API token reaches one workspace as a member only.
  // H13: a shared-only token reads its own workspace by the audiences, whatever role its user has.
  const readerOf = async (who: Principal, ws: unknown): Promise<Sight | undefined> => {
    if (!readers) return undefined;
    if (who.token && (who.token.role !== "reader" || (await auth.tokenWorkspace(who.token)) !== ws)) return undefined;
    return readers.readerSight(who.user.id, ws);
  };

  app.addHook("onRoute", (route) => {
    const id = route.config?.apiId;
    if (!id || !Object.hasOwn(ACCESS, id)) {
      throw new Error(`${String(route.method)} ${route.url}: no access rule; give it an apiId listed in ACCESS (src/auth/roles.ts)`);
    }
  });

  app.addHook("preHandler", async (req) => {
    const id = req.routeOptions.config?.apiId;
    if (!id) return; // the not-found handler: onRoute gave every route an apiId
    const access: Access | undefined = ACCESS[id];
    if (!access) throw new HubError(403, "no access rule for this endpoint");
    if (access === "public") return;
    const who = await auth.principal(req.headers.authorization, req.headers.cookie);
    req.principal = who;
    // H13: a shared-only token calls the endpoints of its list, which answer by the audiences; every other one refuses it.
    if (who.token?.role === "reader" && !SHARED_ONLY.has(id)) throw new HubError(403, "a shared-only token can't call this endpoint");
    if (!SAFE.has(req.method)) auth.checkCsrf(who, req.headers["x-csrf-token"]);
    if (access === "user") return;
    if (access === "session" || access === "admin") {
      if (who.via !== "session") throw new HubError(403, "an API token can't call this endpoint");
      if (access === "admin" && !who.user.admin) throw new HubError(403, "only an org admin can do this");
      return;
    }
    // A workspace route: a non-member gets the same 404 as a workspace that doesn't exist (AC5).
    const ws = (req.params as { ws?: unknown } | undefined)?.ws;
    const role = await auth.roleIn(who, ws);
    if (access === "reader") {
      // US-H5.3: a member reads all of it, a group reader what the audiences share with them, anyone else gets the 404.
      req.sight = role ? ALL : await readerOf(who, ws);
      if (!req.sight) throw new HubError(404, `no workspace ${String(ws)}`);
      return;
    }
    if (!role) {
      // US-H5.3/AC4: a group reader knows the workspace, so the rest of it answers 403; anyone else the 404 (AC5).
      if (await readerOf(who, ws)) throw new HubError(403, `${String(ws)} shares only its docs with you`);
      throw new HubError(404, `no workspace ${String(ws)}`);
    }
    if (rank(role) < rank(access)) throw new HubError(403, `this needs the ${access} role in ${String(ws)}`);
  });
}
