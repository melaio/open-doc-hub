// US-H5.1 — org-wide user groups: an org admin creates, renames and deletes them and sets their members (users in no
// workspace too); any signed-in user lists their ids and names for the audience picker; offboarding drops a user's
// group memberships and a disabled user loses access on their next request.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, login, startHub, withSession, type Hub, type Send } from "./hub";

let hub: Hub;
let bob: { id: string; email: string; password: string };
let asBob: Send;

beforeEach(async () => {
  hub = await startHub();
  // Bob is in no workspace.
  bob = await addUser(hub, "bob@hub.test");
  const session = await login(hub.raw, bob.email, bob.password);
  asBob = (o) => hub.raw(withSession(session, o));
});
afterEach(() => hub.close());

const create = (name: unknown) => hub.app.inject({ method: "POST", url: "/api/groups", payload: { name } });
const get = (id: string) => hub.app.inject({ method: "GET", url: `/api/groups/${id}` });
const rename = (id: string, name: unknown) => hub.app.inject({ method: "PATCH", url: `/api/groups/${id}`, payload: { name } });
const remove = (id: string) => hub.app.inject({ method: "DELETE", url: `/api/groups/${id}` });
const addMember = (id: string, email: string) => hub.app.inject({ method: "PUT", url: `/api/groups/${id}/members/${email}` });
const dropMember = (id: string, email: string) => hub.app.inject({ method: "DELETE", url: `/api/groups/${id}/members/${email}` });
const list = async (send: Send = (o) => hub.app.inject(o)) => (await send({ method: "GET", url: "/api/groups" })).json().groups;

async function made(name: string): Promise<string> {
  const res = await create(name);
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

describe("US-H5.1 user groups", () => {
  it("AC1: an admin creates a group with a name unique without regard to case; bad names 400, non-admins 403", async () => {
    const res = await create("Partners");
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers["x-api-id"]).toBe("API-GROUP-CREATE");
    expect(res.json()).toEqual({ id: expect.any(String), name: "Partners", members: 0 });
    expect((await create(" partners ")).statusCode).toBe(409);
    expect((await create("")).statusCode).toBe(400);
    expect((await create("   ")).statusCode).toBe(400);
    expect((await create(42)).statusCode).toBe(400);
    expect((await create("x".repeat(61))).statusCode).toBe(400);
    expect((await create("x".repeat(60))).statusCode).toBe(201);
    expect((await asBob({ method: "POST", url: "/api/groups", payload: { name: "Mine" } })).statusCode).toBe(403);
  });

  it("AC2: an admin adds a user who is in no workspace and removes them; unknown users and groups 404; admin-only", async () => {
    const id = await made("Support");
    const added = await addMember(id, bob.email);
    expect(added.statusCode, added.body).toBe(200);
    expect(added.headers["x-api-id"]).toBe("API-GROUP-MEMBER-SET");
    expect(added.json()).toEqual({ id: bob.id, email: bob.email, name: "bob", disabled: false });
    // Adding again changes nothing.
    expect((await addMember(id, "BOB@hub.test")).statusCode).toBe(200);
    expect((await get(id)).json().members).toHaveLength(1);
    expect((await addMember(id, "ghost@hub.test")).statusCode).toBe(404);
    expect((await addMember("nope", bob.email)).statusCode).toBe(404);
    expect((await asBob({ method: "PUT", url: `/api/groups/${id}/members/${bob.email}` })).statusCode).toBe(403);
    expect((await asBob({ method: "DELETE", url: `/api/groups/${id}/members/${bob.email}` })).statusCode).toBe(403);

    const dropped = await dropMember(id, bob.email);
    expect(dropped.statusCode, dropped.body).toBe(204);
    expect(dropped.headers["x-api-id"]).toBe("API-GROUP-MEMBER-REMOVE");
    expect((await dropMember(id, bob.email)).statusCode).toBe(404);
    expect((await dropMember(id, "ghost@hub.test")).statusCode).toBe(404);
    expect((await get(id)).json().members).toEqual([]);
  });

  it("AC3: an admin renames a group (409 on another group's name) and deletes it with its memberships", async () => {
    const id = await made("Support");
    await made("Partners");
    await addMember(id, bob.email);
    const res = await rename(id, "Customer support");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-GROUP-UPDATE");
    expect(res.json()).toEqual({ id, name: "Customer support" });
    expect((await rename(id, "PARTNERS")).statusCode).toBe(409);
    expect((await rename(id, "")).statusCode).toBe(400);
    expect((await rename(id, "customer SUPPORT")).statusCode).toBe(200);
    expect((await rename("nope", "Other")).statusCode).toBe(404);

    const deleted = await remove(id);
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(deleted.headers["x-api-id"]).toBe("API-GROUP-DELETE");
    expect((await get(id)).statusCode).toBe(404);
    expect((await remove(id)).statusCode).toBe(404);
    expect((await list()).map((g: { name: string }) => g.name)).toEqual(["Partners"]);
    // The name is free again.
    expect((await create("Customer support")).statusCode).toBe(201);
  });

  it("AC4: offboarding removes the user's group memberships; a disabled user loses access on their next request", async () => {
    const id = await made("Partners");
    await addMember(id, bob.email);
    const carol = await addUser(hub, "carol@hub.test");
    await addMember(id, carol.email);
    const asCarol: Send = async (o) => hub.raw(withSession(await login(hub.raw, carol.email, carol.password), o));
    expect((await asCarol({ method: "GET", url: "/api/groups" })).statusCode).toBe(200);

    const off = await hub.app.inject({ method: "POST", url: `/api/users/${bob.id}/offboard` });
    expect(off.statusCode, off.body).toBe(200);
    expect((await get(id)).json().members.map((m: { email: string }) => m.email)).toEqual([carol.email]);
    expect((await asBob({ method: "GET", url: "/api/groups" })).statusCode).toBe(401);

    const session = await login(hub.raw, carol.email, carol.password);
    expect((await hub.app.inject({ method: "PATCH", url: `/api/users/${carol.id}`, payload: { disabled: true } })).statusCode).toBe(200);
    expect((await hub.raw(withSession(session, { method: "GET", url: "/api/groups" }))).statusCode).toBe(401);
    expect((await get(id)).json().members).toEqual([{ id: carol.id, email: carol.email, name: "carol", disabled: true }]);
  });

  it("AC5: any signed-in user lists ids and names; member counts and member lists only for admins", async () => {
    const id = await made("Support");
    await made("Partners");
    await addMember(id, bob.email);
    const res = await asBob({ method: "GET", url: "/api/groups" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-GROUP-LIST");
    expect(res.json().groups).toEqual([{ id: expect.any(String), name: "Partners" }, { id, name: "Support" }]);
    expect(await list()).toEqual([{ id: expect.any(String), name: "Partners", members: 0 }, { id, name: "Support", members: 1 }]);

    expect((await asBob({ method: "GET", url: `/api/groups/${id}` })).statusCode).toBe(403);
    const one = await get(id);
    expect(one.statusCode, one.body).toBe(200);
    expect(one.headers["x-api-id"]).toBe("API-GROUP-GET");
    expect(one.json()).toEqual({ id, name: "Support", members: [{ id: bob.id, email: bob.email, name: "bob", disabled: false }] });
    expect((await get("nope")).statusCode).toBe(404);
  });
});
