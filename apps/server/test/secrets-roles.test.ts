// US-H1.4/AC4, AC5 — what viewers, editors and owners get of an env's secrets.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../src/auth/roles";
import { addUser, collection, fixture, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const STAGING = fixture("env/staging.json");
/** env/staging.json's secret values. */
const VALUES = ["sk-staging-123", "hunter2", "pa55", "sk-user-456"];
const ROLES: Role[] = ["viewer", "editor", "owner"];

let hub: Hub;
const lines: string[] = [];
const as = {} as Record<Role, Send>;

beforeAll(async () => {
  hub = await startHub(undefined, { logger: { level: "info", stream: { write: (line: string) => void lines.push(line) } } });
  await collection(hub.app);
  // unset.json: the admin profile's password has no value yet.
  for (const [file, text] of [["staging.json", STAGING], ["unset.json", STAGING.replace('"hunter2"', '""')]] as const) {
    const res = await importBytes(hub.app, file, text);
    if (res.statusCode !== 201) throw new Error(res.body);
  }
  // A file put straight into the data folder, never imported: it still holds its values on disk.
  await writeFile(join(hub.dataDir, "w", "c", "dropped.json"), STAGING);
  for (const role of ROLES) {
    const user = await addUser(hub, `${role}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    as[role] = (o) => hub.raw(withSession(session, o));
  }
});
afterAll(() => hub.close());

/** The variables named apiKey or password of a notebook's env cell, wherever they are. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function secretVars(notebook: { cells: { kind: string; data?: any }[] }): unknown[] {
  const data = notebook.cells.find((c) => c.kind === "beepost")!.data;
  return [...data.vars, ...data.profiles.flatMap((p: { vars: unknown[] }) => p.vars)]
    .filter((v: { key: string }) => v.key === "apiKey" || v.key === "password");
}

describe("US-H1.4/AC4 a viewer", () => {
  it.each(["staging.json", "dropped.json"])("gets %s from API-NOTEBOOK-GET and API-NOTEBOOK-EXPORT with every secret value empty", async (file) => {
    for (const url of [`${NB}/notebooks/${file}`, `${NB}/export/${file}`]) {
      const res = await as.viewer({ method: "GET", url });
      expect(res.statusCode, res.body).toBe(200);
      for (const v of VALUES) expect(res.body, url).not.toContain(v);
      const vars = secretVars(url.includes("/export/") ? res.json() : res.json().notebook);
      expect(vars).toHaveLength(4);
      for (const v of vars) expect(v).toMatchObject({ value: "", secret: true });
    }
  });

  it("gets only each secret's name, profile and whether it is set from API-SECRET-LIST", async () => {
    const res = await as.viewer({ method: "GET", url: `${NB}/secrets/unset.json` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SECRET-LIST");
    expect(res.json()).toEqual({
      secrets: [
        { name: "apiKey", set: true },
        { name: "password", profile: "admin", set: false },
        { name: "password", profile: "user", set: true },
        { name: "apiKey", profile: "user", set: true },
      ],
    });
    for (const v of VALUES) expect(res.body).not.toContain(v);
  });

  it("can't reveal a value: API-SECRET-REVEAL answers 403", async () => {
    const res = await as.viewer({ method: "POST", url: `${NB}/reveal/staging.json`, payload: { name: "apiKey" } });
    expect(res.statusCode).toBe(403);
    expect(res.headers["x-api-id"]).toBe("API-SECRET-REVEAL");
    for (const v of VALUES) expect(res.body).not.toContain(v);
  });
});

describe("US-H1.4/AC5 editors and owners", () => {
  it.each(["editor", "owner"] as const)("%s: no read returns a value; API-SECRET-REVEAL does, and logs the user and the variable, not the value", async (role) => {
    for (const url of [`${NB}/notebooks/staging.json`, `${NB}/export/staging.json`, `${NB}/secrets/staging.json`]) {
      const res = await as[role]({ method: "GET", url });
      expect(res.statusCode, res.body).toBe(200);
      for (const v of VALUES) expect(res.body, url).not.toContain(v);
    }
    const before = lines.length;
    const res = await as[role]({ method: "POST", url: `${NB}/reveal/staging.json`, payload: { name: "password", profile: "admin" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SECRET-REVEAL");
    expect(res.json()).toEqual({ name: "password", profile: "admin", value: "hunter2" });
    const logged = lines.slice(before).map((l) => JSON.parse(l)).filter((l) => l.msg === "secret revealed");
    expect(logged).toHaveLength(1);
    expect(logged[0].secret).toEqual({ user: `${role}@hub.test`, workspace: "w", collection: "c", notebook: "staging.json", profile: "admin", variable: "password" });
    for (const v of VALUES) expect(lines.join("")).not.toContain(v);
  });

  it("API-SECRET-REVEAL answers 404 for a secret with no value", async () => {
    const res = await as.editor({ method: "POST", url: `${NB}/reveal/unset.json`, payload: { name: "password", profile: "admin" } });
    expect(res.statusCode).toBe(404);
  });
});
