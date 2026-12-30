// US-H3.3 — an org admin sees a user's workspaces and roles (API-USER-WORKSPACES), changes their email
// (API-USER-UPDATE) and offboards them (API-USER-OFFBOARD): disabled, signed out, tokens and memberships gone in one
// step; refused while they alone own a workspace or are the last active admin; notebooks they saved keep their name.
// US-H3.4/AC1: API-TOKEN-LIST shows a token's last use.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN, addUser, bearer, collection, fixture, login, NB, setRole, startHub, withSession, type Hub, type Send, type Session } from "./hub";
import { Browser, KINDS, startForges } from "./testdata/fake-forge";

const NOTEBOOK = fixture("example-get.json");

let hub: Hub;
let bob: { id: string; email: string; password: string };
let session: Session;
let asBob: Send;

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  bob = await addUser(hub, "bob@hub.test", "editor");
  session = await login(hub.raw, bob.email, bob.password);
  asBob = (o) => hub.raw(withSession(session, o));
});
afterEach(() => hub.close());

async function mint(workspace = "w"): Promise<string> {
  const res = await asBob({ method: "POST", url: "/api/tokens", payload: { name: "ci", workspace, role: "viewer" } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().token;
}

const offboard = (id: string) => hub.app.inject({ method: "POST", url: `/api/users/${id}/offboard` });
const access = async (id: string) => (await hub.app.inject({ method: "GET", url: `/api/users/${id}/workspaces` })).json();

describe("US-H3.3 user admin", () => {
  it("AC1: an admin sees the user's workspaces with their roles and their token count; others get 403", async () => {
    expect((await asBob({ method: "POST", url: "/api/workspaces", payload: { name: "b" } })).statusCode).toBe(201);
    await mint();
    const res = await hub.app.inject({ method: "GET", url: `/api/users/${bob.id}/workspaces` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-USER-WORKSPACES");
    expect(res.json()).toEqual({ workspaces: [{ name: "b", role: "owner" }, { name: "w", role: "editor" }], tokens: 1 });
    expect((await asBob({ method: "GET", url: `/api/users/${bob.id}/workspaces` })).statusCode).toBe(403);
    expect((await hub.app.inject({ method: "GET", url: "/api/users/nobody/workspaces" })).statusCode).toBe(404);
  });

  it("AC2: a new email signs the user out; a taken or invalid one answers 409 or 400", async () => {
    const patch = (email: unknown) => hub.app.inject({ method: "PATCH", url: `/api/users/${bob.id}`, payload: { email } });
    expect((await patch(ADMIN.email)).statusCode).toBe(409);
    expect((await patch("not-an-email")).statusCode).toBe(400);
    expect((await patch(42)).statusCode).toBe(400);
    expect((await asBob({ method: "GET", url: "/api/auth/me" })).statusCode).toBe(200);

    const res = await patch("Robert@Hub.test");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().email).toBe("robert@hub.test");
    expect((await asBob({ method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
    await expect(login(hub.raw, bob.email, bob.password)).rejects.toThrow(/401/);

    // The same email again changes nothing and keeps the sessions.
    const again = await login(hub.raw, "robert@hub.test", bob.password);
    expect((await patch("robert@hub.test")).statusCode).toBe(200);
    expect((await hub.raw(withSession(again, { method: "GET", url: "/api/auth/me" }))).statusCode).toBe(200);
  });

  it("AC3: offboarding disables the user and drops their sessions, tokens and memberships", async () => {
    const token = await mint();
    expect((await hub.raw(bearer(token, { method: "GET", url: "/api/workspaces" }))).statusCode).toBe(200);
    const res = await offboard(bob.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-USER-OFFBOARD");
    expect(res.json()).toMatchObject({ id: bob.id, disabled: true });
    expect((await asBob({ method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
    expect((await hub.raw(bearer(token, { method: "GET", url: "/api/workspaces" }))).statusCode).toBe(401);
    const members = (await hub.app.inject({ method: "GET", url: "/api/workspaces/w/members" })).json().members.map((m: { email: string }) => m.email);
    expect(members).not.toContain(bob.email);
    expect(await access(bob.id)).toEqual({ workspaces: [], tokens: 0 });
    await expect(login(hub.raw, bob.email, bob.password)).rejects.toThrow(/401/);
  });

  it("AC4: the only owner of a workspace or the last active admin can't be offboarded, and nothing changes", async () => {
    expect((await asBob({ method: "POST", url: "/api/workspaces", payload: { name: "b" } })).statusCode).toBe(201);
    const token = await mint();
    const refused = await offboard(bob.id);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json().workspaces).toEqual(["b"]);
    expect((await asBob({ method: "GET", url: "/api/auth/me" })).statusCode).toBe(200);
    expect((await hub.raw(bearer(token, { method: "GET", url: "/api/workspaces" }))).statusCode).toBe(200);
    expect((await access(bob.id)).workspaces).toHaveLength(2);

    // Once another member owns b, bob can go.
    await addUser(hub, "ann@hub.test", "owner", "b");
    expect((await offboard(bob.id)).statusCode).toBe(200);

    // The admin owns w alone: give w a second owner, so the last-admin rule is what refuses.
    await setRole(hub, "ann@hub.test", "owner", "w");
    const adminId = (await hub.app.inject({ method: "GET", url: "/api/auth/me" })).json().user.id;
    const last = await offboard(adminId);
    expect(last.statusCode, last.body).toBe(409);
    expect(last.json().error).toMatch(/org admin/);
    expect((await hub.app.inject({ method: "GET", url: "/api/auth/me" })).statusCode).toBe(200);
  });

  it("AC5: notebooks the offboarded user saved still show their name as author", async () => {
    const saved = await asBob({ method: "POST", url: `${NB}/notebooks?file=mine.json`, headers: { "content-type": "application/json" }, payload: NOTEBOOK });
    expect(saved.statusCode, saved.body).toBe(201);
    expect((await offboard(bob.id)).statusCode).toBe(200);
    const list = (await hub.app.inject({ method: "GET", url: `${NB}/notebooks` })).json().notebooks as { file: string; updatedBy: unknown }[];
    expect(list.find((n) => n.file === "mine.json")?.updatedBy).toEqual({ email: bob.email, name: "bob" });
  });
});

describe("US-H3.4 token last use", () => {
  it("AC1: API-TOKEN-LIST shows when a token was last used", async () => {
    const token = await mint();
    const list = async () => (await asBob({ method: "GET", url: "/api/tokens" })).json().tokens as { lastUsedAt: string | null }[];
    expect((await list())[0]?.lastUsedAt).toBeNull();
    expect((await hub.raw(bearer(token, { method: "GET", url: "/api/workspaces" }))).statusCode).toBe(200);
    expect((await list())[0]?.lastUsedAt).toEqual(expect.any(String));
  });
});

describe("US-H11.7/AC5 offboarding and the forge accounts", () => {
  it("deletes the user's forge tokens, which don't come back when the user is enabled again", async () => {
    const forges = await startForges();
    try {
      await hub.close();
      hub = await startHub(undefined, forges.options);
      const ana = await addUser(hub, "ana@hub.test");
      const browser = new Browser(hub.raw);
      await browser.signIn(ana.email, ana.password);
      for (const kind of KINDS) await browser.connect(forges[kind]);
      const rows = () => hub.app.store.database.query("SELECT * FROM forge_accounts");
      expect(await rows()).toHaveLength(2);
      expect((await offboard(ana.id)).statusCode).toBe(200);
      expect(await rows()).toEqual([]);

      const enabled = await hub.app.inject({ method: "PATCH", url: `/api/users/${ana.id}`, payload: { disabled: false } });
      expect(enabled.statusCode, enabled.body).toBe(200);
      await browser.signIn(ana.email, ana.password);
      const accounts = (await browser.get("/api/forge")).json().forges.map((f: { account: unknown }) => f.account);
      expect(accounts).toEqual([null, null]);
    } finally {
      await forges.close();
    }
  });
});
