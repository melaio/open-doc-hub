// US-H3.8 — each API-SECRET-REVEAL leaves a row (user, time, collection, env, profile, variable), never the value (AC1);
// API-SECRET-HISTORY gives them to owners, newest first, filtered by variable and user (AC2); rows older than 90 days go
// with the daily job (AC3).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, collection, fixture, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const DAY = 24 * 60 * 60 * 1000;
const HISTORY = "/api/workspaces/w/env/history";

interface Reveal { at: string; user: { email: string; name: string } | null; collection: string; env: string; profile?: string; variable: string }

let hub: Hub;
let owner: Send;
let editor: Send;
let viewer: Send;

async function as(email: string, role: "viewer" | "editor" | "owner"): Promise<Send> {
  await addUser(hub, email, role);
  const session = await login(hub.raw, email, `${email}-password`);
  return (o) => hub.raw(withSession(session, o));
}

const reveal = (send: Send, payload: Record<string, string>) => send({ method: "POST", url: `${NB}/reveal/env.json`, payload });
const history = async (send: Send, query = "") => (await send({ method: "GET", url: `${HISTORY}${query}` })).json().reveals as Reveal[];

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  expect((await importBytes(hub.app, "env.json", fixture("env/staging.json"))).statusCode).toBe(201);
  owner = await as("own@hub.test", "owner");
  editor = await as("ed@hub.test", "editor");
  viewer = await as("vi@hub.test", "viewer");
  expect((await reveal(editor, { name: "apiKey" })).json().value).toBe("sk-staging-123");
  expect((await reveal(editor, { name: "password", profile: "admin" })).json().value).toBe("hunter2");
});
afterEach(() => hub.close());

describe("US-H3.8 secret reveal history", () => {
  it("AC1: each reveal writes a row with the user, time and variable, never the value", async () => {
    const { db, t } = hub.app.store.database;
    const rows = await db.select().from(t.secretReveals);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.collection, r.env, r.profile, r.name]).sort()).toEqual([["c", "env.json", "", "apiKey"], ["c", "env.json", "admin", "password"]]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("sk-staging-123");
    expect(text).not.toContain("hunter2");
  });

  it("AC2: owners get the rows newest first, filtered by variable and user; editors and viewers get 403", async () => {
    const res = await owner({ method: "GET", url: HISTORY });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SECRET-HISTORY");
    const all = res.json().reveals as Reveal[];
    expect(all).toHaveLength(2);
    expect(all[0]!.at >= all[1]!.at).toBe(true);
    expect(all).toContainEqual({ at: expect.any(String), user: { email: "ed@hub.test", name: "ed" }, collection: "c", env: "env.json", profile: "admin", variable: "password" });
    expect(await history(owner, "?variable=apiKey")).toEqual([{ at: expect.any(String), user: { email: "ed@hub.test", name: "ed" }, collection: "c", env: "env.json", variable: "apiKey" }]);
    expect(await history(owner, "?user=ED@hub.test")).toHaveLength(2);
    expect(await history(owner, "?user=vi@hub.test")).toEqual([]);
    expect((await editor({ method: "GET", url: HISTORY })).statusCode).toBe(403);
    expect((await viewer({ method: "GET", url: HISTORY })).statusCode).toBe(403);
  });

  it("AC3: rows older than 90 days go with the daily job", async () => {
    await hub.app.store.secrets.forgetReveals(Date.now() + 89 * DAY);
    expect(await history(owner)).toHaveLength(2);
    await hub.app.store.secrets.forgetReveals(Date.now() + 91 * DAY);
    expect(await history(owner)).toEqual([]);
  });
});
