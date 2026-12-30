// The hub's MCP server (US-H4.1): one per request, for the API token that sent it. It lists the tools the token's role
// allows (AC3) and checks each call with the ACCESS row of the endpoint the tool wraps (AC4). H13: a shared-only token has no
// role; it gets the `shared` tools, which answer by its sight.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { FastifyBaseLogger } from "fastify";
import pkg from "../../package.json" with { type: "json" };
import { ACCESS, tokenMay } from "../auth/roles";
import type { AuthService, Principal } from "../auth/service";
import { ALL, type AudienceStore } from "../storage/audience";
import { HubError } from "../storage/errors";
import type { Tool } from "./tools";

export interface McpDeps { auth: AuthService; audiences: Pick<AudienceStore, "readerSight">; tools: readonly Tool[] }

const textOf = (value: string | object): CallToolResult => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
});

/**
 * AC5: an error as the API answers it (`{ error, ...extra }`) plus its status; anything but a HubError is logged and
 * answers "internal error". AC4: every 404 reads the same, so it never tells what exists outside the token's reach.
 */
function errorOf(err: unknown, log: FastifyBaseLogger): { error: string; status: number } {
  if (!(err instanceof HubError)) {
    log.error({ err }, "mcp tool failed");
    return { error: "internal error", status: 500 };
  }
  if (err.status === 404) return { error: "not found", status: 404 };
  return { ...err.extra, error: err.message, status: err.status };
}

/** The low-level Server rather than McpServer: the list depends on the caller, and a hidden tool called by name answers 403. */
export async function mcpServer({ auth, audiences, tools }: McpDeps, principal: Principal, log: FastifyBaseLogger): Promise<Server> {
  // A token reaches one workspace; none once that is in the trash or the user is no longer a member.
  // H13: a shared-only one reaches its own by the audiences alone, read here for each request.
  const reader = principal.token?.role === "reader" ? principal.token : undefined;
  const ws: string | undefined = reader ? await auth.tokenWorkspace(reader) : [...((await auth.visibleWorkspaces(principal)) ?? [])][0];
  const role = ws === undefined ? undefined : await auth.roleIn(principal, ws);
  const sight = reader ? await audiences.readerSight(principal.user.id, ws) : role && ALL;
  const may = (t: Tool): boolean => (role ? tokenMay(t.apiId, role) : !!sight && !!t.shared);

  const server = new Server({ name: "beepost-hub", version: pkg.version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.filter(may).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: toJsonSchemaCompat(t.input) as { type: "object" },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
    const t = tools.find((x) => x.name === params.name);
    if (!t) throw new McpError(ErrorCode.InvalidParams, `unknown tool ${params.name}`);
    const input = params.arguments ?? {};
    let status = 200;
    let target: string | undefined;
    try {
      // The order of the routes' access check (auth/hook.ts): the workspace's 404 first, then the role's 403.
      if (!ws || !sight || (input.workspace !== undefined && input.workspace !== ws)) throw new HubError(404, "not found");
      if (!may(t)) throw new HubError(403, `forbidden: ${t.name} needs ${role ? `the ${ACCESS[t.apiId]} role in ${ws}` : "more than a shared-only token"}`);
      const parsed = t.input.safeParse(input);
      if (!parsed.success) {
        throw new HubError(400, parsed.error.issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join("; "));
      }
      const args = parsed.data as never;
      target = t.target?.(args);
      return textOf(await t.handler(args, { principal, ws, role, sight }));
    } catch (err) {
      const e = errorOf(err, log);
      status = e.status;
      return { ...textOf(e), isError: true };
    } finally {
      // AC6: one line per call, refused ones too (without a target when the arguments were never read).
      if (t.target) {
        log.info({ mcp: { user: principal.user.email, token: principal.token?.id, tool: t.name, workspace: ws, target, status } }, "mcp tool call");
      }
    }
  });

  return server;
}
