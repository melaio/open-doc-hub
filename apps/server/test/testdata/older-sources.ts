// H14.1 — a database as the hub left it before docs_sources: the git source tables of H7 with their rows, on SQLite and
// Postgres, to start a hub on.
import type { Database } from "../../src/db";
import type { SecretCipher } from "../../src/secrets/cipher";
import { sourceAad } from "../../src/secrets/service";

/** A row of the old git_sources table. */
export interface OldSource {
  workspace_id: string;
  state: string;
  url: string;
  branch: string;
  folder: string | null;
  credential: string;
  token: string | null;
  private_key: string | null;
  key_id: string;
  public_key: string | null;
  head: string | null;
  last_pull_at: string | null;
  last_push_at: string | null;
  last_error: string | null;
  attached_by: string | null;
  attached_at: string | null;
  updated_at: string;
  webhook_secret: string | null;
}

/** A row of docs_sources: the old columns, its own id, its folder and the id its secrets were sealed with. */
export interface DocsSource extends OldSource { id: string; mount: string; seal_id: string }

export const AT = "2026-01-02T03:04:05.000Z";

/** An old row of `workspaceId`, its plain secrets sealed as H7 did: bound to the workspace's id. */
export function oldSource(
  workspaceId: string, cipher: SecretCipher, row: Partial<OldSource>, plain: { token?: string; ssh?: string; webhook?: string },
): OldSource {
  const seal = (kind: "token" | "ssh" | "webhook") => {
    const text = plain[kind];
    return text === undefined ? null : cipher.seal(text, sourceAad(workspaceId, kind));
  };
  return {
    workspace_id: workspaceId, state: "attached", url: "", branch: "main", folder: null, credential: "none",
    token: seal("token"), private_key: seal("ssh"), key_id: cipher.keyId, public_key: null, head: null,
    last_pull_at: AT, last_push_at: null, last_error: null, attached_by: "someone", attached_at: AT, updated_at: AT,
    webhook_secret: seal("webhook"), ...row,
  };
}

const OLD_TABLES = [
  `CREATE TABLE git_sources (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    state text NOT NULL,
    url text NOT NULL,
    branch text NOT NULL,
    folder text,
    credential text NOT NULL,
    token text,
    private_key text,
    key_id text,
    public_key text,
    head text,
    last_pull_at text,
    last_push_at text,
    last_error text,
    attached_by text,
    attached_at text,
    updated_at text NOT NULL,
    webhook_secret text
  )`,
  `CREATE TABLE git_sync_events (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL,
    result text NOT NULL,
    commit_id text,
    error text,
    at text NOT NULL
  )`,
];

/** Puts the git source tables back as they were before docs_sources, holding `sources`. */
export async function olderDatabase(database: Database, sources: OldSource[]): Promise<void> {
  for (const table of ["git_sync_events", "docs_sources", "git_sources"]) await database.exec(`DROP TABLE IF EXISTS ${table}`);
  for (const statement of OLD_TABLES) await database.exec(statement);
  await database.batch(sources.map((row) => {
    const columns = Object.keys(row);
    return { sql: `INSERT INTO git_sources (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, params: Object.values(row) };
  }));
}

/** The rows of docs_sources, in the order of their workspace ids. */
export async function docsSources(database: Database): Promise<DocsSource[]> {
  const rows = await database.query<DocsSource>("SELECT * FROM docs_sources");
  return rows.map((r) => ({ ...r })).sort((a, b) => (a.workspace_id < b.workspace_id ? -1 : 1));
}

/** The id of each workspace, by its name. */
export async function workspaceIds(database: Database): Promise<Record<string, string>> {
  const rows = await database.query<{ id: string; name: string }>("SELECT id, name FROM workspaces");
  return Object.fromEntries(rows.map((r) => [r.name, r.id]));
}
