// US-H3.5 — API-ENV-LIST: every env notebook of a workspace with its profiles and variables (name, secret or plain, set
// or not), never a value (AC1); API-SECRET-DELETE removes one stored value while the file keeps the variable (AC2); a
// stored secret the file no longer names is listed as stale and can be deleted (AC4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, collection, fixture, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

interface Var { name: string; profile?: string; secret: boolean; set: boolean }
interface Env { collection: string; file: string; name: string; profiles: { id: string; name: string }[]; vars: Var[]; stale: { name: string; profile?: string; set: boolean }[] }

let hub: Hub;
let editor: Send;
let viewer: Send;

async function as(email: string, role: "viewer" | "editor"): Promise<Send> {
  await addUser(hub, email, role);
  const session = await login(hub.raw, email, `${email}-password`);
  return (o) => hub.raw(withSession(session, o));
}

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  expect((await importBytes(hub.app, "env.json", fixture("env/staging.json"))).statusCode).toBe(201);
  expect((await importBytes(hub.app, "base.json", fixture("example-get.json"))).statusCode).toBe(201);
  editor = await as("ed@hub.test", "editor");
  viewer = await as("vi@hub.test", "viewer");
});
afterEach(() => hub.close());

const envs = async (send: Send) => (await send({ method: "GET", url: "/api/workspaces/w/env" })).json().envs as Env[];
const del = (send: Send, query: string) => send({ method: "DELETE", url: `${NB}/secrets/env.json?${query}` });

describe("US-H3.5 env list", () => {
  it("AC1: a member gets every env notebook with its profiles and which variables are set, never a value", async () => {
    const res = await viewer({ method: "GET", url: "/api/workspaces/w/env" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-ENV-LIST");
    const list = res.json().envs as Env[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ collection: "c", file: "env.json", name: "Staging", profiles: [{ id: "admin", name: "Admin" }, { id: "user", name: "User" }], stale: [] });
    expect(list[0]!.vars).toEqual(expect.arrayContaining([
      { name: "baseUrl", secret: false, set: true },
      { name: "apiKey", secret: true, set: true },
      { name: "password", profile: "admin", secret: true, set: true },
      { name: "username", profile: "user", secret: false, set: true },
    ]));
    for (const value of ["sk-staging-123", "hunter2", "pa55", "sk-user-456", "staging.example.com"]) expect(res.body).not.toContain(value);
  });

  it("AC2: an editor deletes a stored value; the file keeps the variable and the list shows it not set; a viewer gets 403", async () => {
    expect((await del(viewer, "name=apiKey")).statusCode).toBe(403);
    const res = await del(editor, "name=apiKey");
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-SECRET-DELETE");
    const vars = (await envs(viewer))[0]!.vars;
    expect(vars.find((v) => v.name === "apiKey" && !v.profile)).toEqual({ name: "apiKey", secret: true, set: false });
    expect(vars.find((v) => v.name === "apiKey" && v.profile === "user")).toEqual({ name: "apiKey", profile: "user", secret: true, set: true });
    const file = JSON.parse((await editor({ method: "GET", url: `${NB}/export/env.json` })).body);
    const data = file.cells.find((c: { kind: string }) => c.kind === "beepost").data;
    expect(data.vars.find((v: { key: string }) => v.key === "apiKey")).toMatchObject({ value: "", secret: true });
    expect((await del(editor, "name=apiKey")).statusCode).toBe(404);
    expect((await editor({ method: "POST", url: `${NB}/reveal/env.json`, payload: { name: "apiKey" } })).statusCode).toBe(404);
    expect((await del(editor, "name=password&profile=admin")).statusCode).toBe(204);
    expect((await del(editor, "profile=admin")).statusCode).toBe(400);
  });

  it("AC4: a stored secret the file no longer names is listed as stale and can be deleted", async () => {
    const { db, t } = hub.app.store.database;
    const row = (await db.select().from(t.notebooks)).find((n) => n.path === "env.json")!;
    await hub.app.store.secrets.put(row.id, [{ profile: "", name: "oldToken", value: "x" }]);
    expect((await envs(viewer))[0]!.stale).toEqual([{ name: "oldToken", set: true }]);
    expect((await del(editor, "name=oldToken")).statusCode).toBe(204);
    expect((await envs(viewer))[0]!.stale).toEqual([]);
  });
});
