// The MCP endpoint (US-H4.1): Streamable HTTP for AI assistants, signed in with an API token. Stateless: each POST gets its
// own server and transport and one JSON answer, so a changed role or a revoked token counts from the next request.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import { mcpServer, type McpDeps } from "../mcp/server";
import { HubError } from "../storage/errors";

/** The request headers the SDK's transport reads. */
const HEADERS = ["accept", "content-type", "mcp-protocol-version"] as const;

export const mcpRoutes: FastifyPluginAsync<McpDeps> = async (app, deps) => {
  const config = { apiId: "API-MCP-ENDPOINT" };

  // AC2: ACCESS `user` also takes a session, so a request without a token stops here, before the access check. With an
  // Authorization header that check reads the token only, never the cookie.
  app.addHook("onRequest", async (req) => {
    if (req.headers.authorization === undefined) throw new HubError(401, "send an API token: Authorization: Bearer <token>");
  });
  app.addHook("onSend", async (_req, reply) => {
    if (reply.statusCode === 401) reply.header("www-authenticate", "Bearer");
  });

  // API-MCP-ENDPOINT — one JSON-RPC message (or batch) in, its answer out
  app.post("/mcp", { config }, async (req, reply) => {
    const server = await mcpServer(deps, principalOf(req), req.log);
    // No sessionIdGenerator: stateless.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    const headers = new Headers();
    for (const name of HEADERS) {
      const value = req.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    try {
      await server.connect(transport);
      // The transport only needs an absolute URL; the body is the one Fastify parsed.
      return reply.send(await transport.handleRequest(new Request("http://localhost/mcp", { method: "POST", headers }), { parsedBody: req.body }));
    } finally {
      await server.close();
    }
  });

  // API-MCP-ENDPOINT — no session to stream to or to end: 405, as the SDK's stateless server; its client expects it
  app.route({
    method: ["GET", "DELETE"],
    url: "/mcp",
    config,
    handler: async (_req, reply) =>
      reply.code(405).header("allow", "POST").send({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }),
  });
};
