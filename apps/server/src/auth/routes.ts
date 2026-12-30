// Sign-in and API token endpoints (US-H1.3/AC1, AC2, AC6, AC7). Who may call each: ACCESS in ./roles.
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { AudienceStore } from "../storage/audience";
import { principalOf } from "./hook";
import { SESSION_COOKIE, SESSION_MS, type AuthService } from "./service";

type Body = Record<string, unknown> | undefined;

/** The session cookie: HttpOnly (page scripts can't read it), SameSite=Lax, Secure over HTTPS. */
const sessionCookie = (req: FastifyRequest, value: string, maxAgeSeconds: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${req.protocol === "https" ? "; Secure" : ""}`;

export const authRoutes: FastifyPluginAsync<{ auth: AuthService; readers: Pick<AudienceStore, "readerSight"> }> = async (app, { auth, readers }) => {
  // API-AUTH-SETUP — the one-time setup link's token creates the first org admin (AC1)
  app.post<{ Body: Body }>("/api/auth/setup", { config: { apiId: "API-AUTH-SETUP" } }, async (req, reply) => {
    const user = await auth.setup(req.body?.token, req.body?.email, req.body?.password, req.body?.name);
    return reply.code(201).send({ user });
  });

  // API-AUTH-LOGIN — sets the session cookie; the answer holds the CSRF token for writes (AC2, AC7)
  app.post<{ Body: Body }>("/api/auth/login", { config: { apiId: "API-AUTH-LOGIN" } }, async (req, reply) => {
    const { sid, csrf, user } = await auth.login(req.body?.email, req.body?.password);
    return reply.header("set-cookie", sessionCookie(req, sid, SESSION_MS / 1000)).send({ user, csrfToken: csrf });
  });

  // API-AUTH-LOGOUT
  app.post("/api/auth/logout", { config: { apiId: "API-AUTH-LOGOUT" } }, async (req, reply) => {
    await auth.logout(principalOf(req));
    return reply.header("set-cookie", sessionCookie(req, "", 0)).code(204).send();
  });

  // API-AUTH-ME — the signed-in user, and the session's CSRF token (for a page that was reloaded)
  app.get("/api/auth/me", { config: { apiId: "API-AUTH-ME" } }, async (req) => {
    const who = principalOf(req);
    return { user: who.user, via: who.via, csrfToken: who.session?.csrf };
  });

  // API-TOKEN-CREATE — { name?, workspace, role }; the token is in this answer only (AC6). H13: role `reader` is shared-only
  app.post<{ Body: Body }>("/api/tokens", { config: { apiId: "API-TOKEN-CREATE" } }, async (req, reply) =>
    reply.code(201).send(await auth.createToken(principalOf(req), req.body ?? {}, readers)));

  // API-TOKEN-LIST — the user's tokens, without their secrets
  app.get("/api/tokens", { config: { apiId: "API-TOKEN-LIST" } }, async (req) => ({ tokens: await auth.listTokens(principalOf(req).user.id) }));

  // API-TOKEN-DELETE — revokes one of the user's tokens
  app.delete<{ Params: { id: string } }>("/api/tokens/:id", { config: { apiId: "API-TOKEN-DELETE" } }, async (req, reply) => {
    await auth.deleteToken(principalOf(req).user.id, req.params.id);
    return reply.code(204).send();
  });
};
