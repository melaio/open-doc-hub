// The metadata database (US-H1.2): HUB_DATABASE_URL picks SQLite (libsql) or Postgres (postgres.js).
import { createClient } from "@libsql/client";
import { drizzle as drizzleSqlite, type LibSQLDatabase } from "drizzle-orm/libsql";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ADDED_COLUMNS, CARRY_OVER, DDL, pgTables, sqliteTables } from "./schema";

export type Tables = typeof sqliteTables;
/**
 * The query API the store uses. Postgres gets the same type: its tables have the same columns and its query
 * builder the same methods (select/insert/update/delete), so one store code runs on both.
 */
export type Db = LibSQLDatabase;

/** One raw statement of Database.batch, with `?` placeholders on both databases. */
export interface Statement { sql: string; params?: unknown[] }

/** `?` → `$1`, `$2`… for Postgres (the statements batch() runs have no `?` inside literals). */
const pgParams = (sql: string): string => {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
};

export interface Database {
  dialect: "sqlite" | "postgres";
  db: Db;
  t: Tables;
  /** Creates the tables and columns that don't exist yet, and carries the old git sources over (H14.1). */
  migrate(): Promise<void>;
  /** US-H2.5: a raw statement (the search index's FTS5 / Postgres tables), run as it is. */
  exec(statement: string): Promise<void>;
  /** US-H2.5: rows of a raw query; `?` on SQLite, `$1`… on Postgres, as each search backend writes it. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** US-H3.3: the statements in one transaction: all of them or none (offboarding, and later trash and key rotation). */
  batch(statements: Statement[]): Promise<void>;
  /** US-H1.8/AC2 (GET /healthz): one trivial query; rejects when the database can't be reached. */
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** The libsql URL of a SQLite HUB_DATABASE_URL (`sqlite:<path>`, `sqlite://<path>`, `file:<path>`, `:memory:`). */
export function sqliteUrlOf(url: string): string | undefined {
  if (url === ":memory:" || url === "sqlite::memory:") return ":memory:";
  if (url.startsWith("file:")) return url;
  if (url.startsWith("sqlite://")) return `file:${url.slice("sqlite://".length)}`;
  if (url.startsWith("sqlite:")) return `file:${url.slice("sqlite:".length)}`;
  return undefined;
}

export async function openDatabase(url: string): Promise<Database> {
  if (/^postgres(ql)?:\/\//.test(url)) {
    const client = postgres(url, { onnotice: () => {}, max: 10 });
    return {
      dialect: "postgres",
      db: drizzlePg({ client }) as unknown as Db,
      t: pgTables as unknown as Tables,
      async migrate() {
        for (const statement of DDL) await client.unsafe(statement);
        for (const c of ADDED_COLUMNS) await client.unsafe(`ALTER TABLE ${c.table} ADD COLUMN IF NOT EXISTS ${c.column} ${c.type}`);
        await client.begin(async (tx) => {
          for (const statement of CARRY_OVER) await tx.unsafe(statement);
        });
      },
      async batch(statements: Statement[]) {
        await client.begin(async (tx) => {
          for (const s of statements) await tx.unsafe(pgParams(s.sql), (s.params ?? []) as never[]);
        });
      },
      async exec(statement: string) {
        await client.unsafe(statement);
      },
      async query<T>(sql: string, params: unknown[] = []) {
        return [...(await client.unsafe(sql, params as never[]))] as T[];
      },
      async ping() {
        await client`select 1`;
      },
      close: () => client.end(),
    };
  }
  const file = sqliteUrlOf(url);
  // The URL is not echoed: it may hold a password.
  if (!file) throw new Error("HUB_DATABASE_URL must start with postgres://, postgresql://, sqlite: or file:");
  const client = createClient({ url: file });
  return {
    dialect: "sqlite",
    db: drizzleSqlite({ client }),
    t: sqliteTables,
    async migrate() {
      await client.execute("PRAGMA foreign_keys = ON");
      for (const statement of DDL) await client.execute(statement);
      for (const c of ADDED_COLUMNS) {
        const columns = await client.execute(`PRAGMA table_info(${c.table})`);
        if (!columns.rows.some((r) => r.name === c.column)) await client.execute(`ALTER TABLE ${c.table} ADD COLUMN ${c.column} ${c.type}`);
      }
      await client.batch([...CARRY_OVER], "write");
    },
    async batch(statements: Statement[]) {
      await client.batch(statements.map((s) => ({ sql: s.sql, args: (s.params ?? []) as never[] })), "write");
    },
    async exec(statement: string) {
      await client.execute(statement);
    },
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await client.execute({ sql, args: params as never[] });
      return result.rows as unknown as T[];
    },
    async ping() {
      await client.execute("select 1");
    },
    close: async () => client.close(),
  };
}
