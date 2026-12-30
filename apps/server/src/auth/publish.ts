// US-H5.2: HUB_PUBLISH_ROLE — who sets a docs audience (and, with US-H5.5, a slug): owner by default, or editor; on top
// of the route's own rule in ACCESS (editor). HUB_PUBLIC_DOCS — whether `public` may be set at all (off by default).
import type { FastifyRequest } from "fastify";
import { HubError } from "../storage/errors";
import { principalOf } from "./hook";
import { rank, type Role } from "./roles";
import type { AuthService } from "./service";

/** HUB_PUBLIC_DOCS: on, true, 1 or yes. */
export const publicDocsOf = (value: unknown): boolean => (typeof value === "string" ? /^(on|true|1|yes)$/i.test(value.trim()) : value === true);

export class Publish {
  constructor(private readonly auth: AuthService, readonly role: Role, readonly publicDocs: boolean) {}

  /** Whether the caller has the publish role in `ws`. */
  async can(req: FastifyRequest, ws: string): Promise<boolean> {
    const role = await this.auth.roleIn(principalOf(req), ws);
    return !!role && rank(role) >= rank(this.role);
  }

  /** 403 unless the caller has the publish role in `ws`. */
  async check(req: FastifyRequest, ws: string): Promise<void> {
    if (!(await this.can(req, ws))) throw new HubError(403, `setting who reads the docs needs the ${this.role} role in ${ws}`);
  }
}
