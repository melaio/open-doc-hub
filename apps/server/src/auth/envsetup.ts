// HUB_ENV_SETUP_ROLE (SCR-BEEPOST-TOOL): saving, importing or deleting an env notebook and setting or revealing its
// secrets need this role in the workspace, on top of the route's own rule in ACCESS (editor for all of them).
import { readNotebook } from "@beepost-hub/format";
import { HubError } from "../storage/errors";
import type { HubStore } from "../storage/store";
import { principalOf, type Caller } from "./hook";
import { rank, type Role } from "./roles";
import type { AuthService } from "./service";

/** Whether the bytes are an env notebook; bytes that aren't a notebook are the store's to refuse. */
export function isEnvBytes(bytes: Buffer): boolean {
  try {
    return readNotebook(JSON.parse(bytes.toString("utf8"))).kind === "env";
  } catch {
    return false;
  }
}

export class EnvSetup {
  constructor(private readonly auth: AuthService, private readonly store: HubStore, readonly role: Role) {}

  /** 403 unless the caller has the env-setup role in `ws`. */
  async check(req: Caller, ws: string): Promise<void> {
    if (this.role === "editor") return; // ACCESS already asks for editor on every route that calls this
    const role = await this.auth.roleIn(principalOf(req), ws);
    if (!role || rank(role) < rank(this.role)) throw new HubError(403, `setting up an environment needs the ${this.role} role in ${ws}`);
  }

  /** check() when the stored notebook, or the bytes about to replace it, is an environment. */
  async checkNotebook(req: Caller, ws: string, col: string, file: string, bytes?: Buffer): Promise<void> {
    if (this.role === "editor") return;
    const stored = await this.store.getNotebook(ws, col, file).then((n) => n.kind, () => undefined);
    if (stored === "env" || (bytes && isEnvBytes(bytes))) await this.check(req, ws);
  }
}
