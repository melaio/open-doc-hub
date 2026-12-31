// The MCP tools' registry format (US-H4.1). A tool wraps one API endpoint: `apiId` is that endpoint's correlation ID, and
// its ACCESS row (auth/roles.ts) decides who sees and calls the tool (AC3, AC4). `tool()` checks a definition when it is
// made, so a tool without an access rule or an audit target stops the start-up.
import { z } from "zod";
import { ACCESS, tokenMay, type Role } from "../auth/roles";
import type { Principal } from "../auth/service";
import type { Sight } from "../storage/audience";

/**
 * Who calls a tool: the API token's user, its workspace, the role it has there now (none for a shared-only token, H13)
 * and what it reads there: everything with a role, else what the audiences share.
 */
export interface ToolContext { principal: Principal; ws: string; role?: Role; sight: Sight }

type Args<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;

export interface ToolDef<S extends z.ZodRawShape> {
  name: string;
  /** For the AI; names the `API-…` ID the tool wraps. */
  description: string;
  apiId: string;
  /** The arguments; `workspace` is added to every tool. */
  input: S;
  /** H13: a shared-only token gets this tool. Only for one that reads and whose handler answers by `ctx.sight`. */
  shared?: true;
  /** AC6: what the call works on (a path), for its audit line; required on a tool that writes, deletes, runs or imports. */
  target?: (args: Args<S>) => string;
  /** The result: text as it is, anything else as JSON. A HubError becomes a tool error (AC5). */
  handler: (args: Args<S>, ctx: ToolContext) => Promise<string | object>;
}

/** A checked tool. The server parses the arguments with `input` before it calls `target` and `handler`. */
export interface Tool {
  name: string;
  description: string;
  apiId: string;
  input: z.AnyZodObject;
  shared?: true;
  target?: (args: never) => string;
  handler: (args: never, ctx: ToolContext) => Promise<string | object>;
}

const WORKSPACE = z.string().optional().describe("The API token's workspace, the only one it reaches; leave it out");

export function tool<S extends z.ZodRawShape>(def: ToolDef<S>): Tool {
  const { name, description, apiId, shared, target, handler } = def;
  if (!tokenMay(apiId, "owner")) throw new Error(`MCP tool ${name}: ${apiId} is not an endpoint an API token can call (ACCESS, src/auth/roles.ts)`);
  if (!description.includes(apiId)) throw new Error(`MCP tool ${name}: its description must name ${apiId}`);
  // A run only needs a viewer, so its ACCESS row doesn't tell that it is audited.
  const audited = ACCESS[apiId] === "editor" || ACCESS[apiId] === "owner" || apiId === "API-RUN-START";
  if (audited && !target) throw new Error(`MCP tool ${name}: ${apiId} is audited, give the tool a target`);
  const shape: z.ZodRawShape = { ...def.input, workspace: WORKSPACE };
  return { name, description, apiId, input: z.object(shape).strict(), shared, target, handler };
}
