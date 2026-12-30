// US-H1.4/AC1, AC2, AC3, AC6 — env secrets: sealed with AES-256-GCM under HUB_SECRET_KEY, kept out of the files.
import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { editBeepostData, envForFile } from "@beepost-hub/format";
import { parseSecretKey, SecretCipher } from "../src/secrets/cipher";
import { secretAad } from "../src/secrets/service";
import { collection, DATABASE_URL, fixture, GOLDEN, importBytes, importMultipart, NB, SECRET_KEY, sha256, startHub, type Hub, type StartOptions } from "./hub";

const STAGING = fixture("env/staging.json");
const EXAMPLE = fixture("env/example.json");
/** env/staging.json's secret values: its variables named apiKey or password (secret in at least one place). */
const STAGING_SECRETS = [
  { profile: "", name: "apiKey", value: "sk-staging-123" },
  { profile: "admin", name: "password", value: "hunter2" },
  { profile: "user", name: "password", value: "pa55" },
  { profile: "user", name: "apiKey", value: "sk-user-456" },
];
/** What Melaio's own envForFile writes for each fixture (packages/format/test/golden). */
const MELAIO_ENV_FOR_FILE = JSON.parse(readFileSync(join(GOLDEN, "envForFile.json"), "utf8")) as Record<string, unknown>;
const asMelaioWrites = (text: string): string => editBeepostData(text, (d) => envForFile(d) as Record<string, unknown>);

const hubs: Hub[] = [];
async function start(dataDir?: string, options?: StartOptions): Promise<Hub> {
  const hub = await startHub(dataDir, options);
  hubs.push(hub);
  return hub;
}
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.close();
});

const onDisk = (hub: Hub, file: string) => readFile(join(hub.dataDir, "w", "c", file), "utf8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const envData = (text: string): any => JSON.parse(text).cells.find((c: { kind: string }) => c.kind === "beepost").data;
const secretRows = (hub: Hub) => hub.app.store.database.db.select().from(hub.app.store.database.t.envSecrets);
const setSecret = (hub: Hub, file: string, body: Record<string, unknown>) =>
  hub.app.inject({ method: "PUT", url: `${NB}/secrets/${file}`, payload: body });
const reveal = (hub: Hub, file: string, name: string, profile?: string) =>
  hub.app.inject({ method: "POST", url: `${NB}/reveal/${file}`, payload: profile ? { name, profile } : { name } });
const placeOf = (r: { profile: string; name: string }) => `${r.profile}/${r.name}`;

async function hubWith(files: Record<string, string> = {}): Promise<Hub> {
  const hub = await start();
  await collection(hub.app);
  for (const [file, text] of Object.entries(files)) {
    const res = await importBytes(hub.app, file, text);
    if (res.statusCode !== 201) throw new Error(res.body);
  }
  return hub;
}

describe("US-H1.4/AC1 setting a secret", () => {
  it("API-SECRET-SET seals the value with AES-256-GCM under HUB_SECRET_KEY; the database never holds it in plain", async () => {
    const hub = await hubWith({ "e.json": EXAMPLE });
    const plain = "tok-plain-value-0123456789";
    const base = await setSecret(hub, "e.json", { name: "k", value: plain });
    expect(base.statusCode, base.body).toBe(200);
    expect(base.headers["x-api-id"]).toBe("API-SECRET-SET");
    expect(base.json()).toMatchObject({ name: "k", set: true });
    expect(base.json()).not.toHaveProperty("value");
    const inProfile = await setSecret(hub, "e.json", { name: "k", profile: "echo", value: plain });
    expect(inProfile.statusCode, inProfile.body).toBe(200);
    expect(inProfile.json()).toMatchObject({ name: "k", profile: "echo", set: true });

    const key = parseSecretKey(SECRET_KEY);
    const { db, t } = hub.app.store.database;
    const [notebook] = await db.select().from(t.notebooks);
    const rows = await secretRows(hub);
    expect(rows.map(placeOf).sort()).toEqual(["/k", "echo/k"]);
    for (const r of rows) {
      expect(r.notebookId).toBe(notebook!.id);
      expect(r.keyId).toBe(new SecretCipher(key).keyId);
      expect(r.value).not.toContain(plain);
      const sealed = Buffer.from(r.value, "base64");
      expect(sealed.includes(plain)).toBe(false);
      expect(sealed.length).toBe(12 + Buffer.byteLength(plain) + 16); // nonce | ciphertext | tag
      // Opened on its own with node:crypto: AES-256-GCM, the first 12 bytes the nonce, the last 16 the tag.
      const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
      d.setAAD(Buffer.from(secretAad(r.notebookId, r)));
      d.setAuthTag(sealed.subarray(sealed.length - 16));
      expect(Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()]).toString("utf8")).toBe(plain);
    }
    // One random nonce per value: the same value in two places gives two nonces and two ciphertexts.
    const [a, b] = rows.map((r) => Buffer.from(r.value, "base64"));
    expect(a!.subarray(0, 12).equals(b!.subarray(0, 12))).toBe(false);
    expect(a!.equals(b!)).toBe(false);
    if (!DATABASE_URL) {
      for (const f of (await readdir(hub.dataDir)).filter((name) => name.startsWith(".hub.sqlite"))) {
        expect((await readFile(join(hub.dataDir, f))).includes(plain), f).toBe(false);
      }
    }
    // Setting it again replaces the value.
    expect((await setSecret(hub, "e.json", { name: "k", value: "second" })).statusCode).toBe(200);
    expect(await secretRows(hub)).toHaveLength(2);
    expect((await reveal(hub, "e.json", "k")).json().value).toBe("second");
  });

  it("answers 400 without a name or a string value, 404 for an unknown profile or notebook, 422 for a request", async () => {
    const hub = await hubWith({ "e.json": EXAMPLE, "get.json": fixture("example-get.json") });
    expect((await setSecret(hub, "e.json", { value: "v" })).statusCode).toBe(400);
    expect((await setSecret(hub, "e.json", { name: "k" })).statusCode).toBe(400);
    expect((await setSecret(hub, "e.json", { name: "k", profile: "nope", value: "v" })).statusCode).toBe(404);
    expect((await setSecret(hub, "none.json", { name: "k", value: "v" })).statusCode).toBe(404);
    expect((await setSecret(hub, "get.json", { name: "k", value: "v" })).statusCode).toBe(422);
    expect(await secretRows(hub)).toEqual([]);
    expect(await onDisk(hub, "e.json")).toBe(EXAMPLE);
  });
});

describe("US-H1.4/AC2 the env file keeps the variable empty", () => {
  it("after API-SECRET-SET the file has an empty value and secret: true for it, as Melaio's envForFile writes it", async () => {
    const hub = await hubWith({ "e.json": EXAMPLE });
    const res = await setSecret(hub, "e.json", { name: "token", value: "t0ken-value" });
    expect(res.statusCode, res.body).toBe(200);
    const text = await onDisk(hub, "e.json");
    expect(envData(text).vars).toContainEqual({ key: "token", value: "", secret: true });
    expect(text).toBe(editBeepostData(EXAMPLE, (d) =>
      envForFile({ ...d, vars: [...(d.vars as unknown[]), { key: "token", value: "", secret: true }] }) as Record<string, unknown>));
    expect(text).not.toContain("t0ken-value");
    expect(res.json().version).toBe(sha256(text));
    const exported = await hub.app.inject({ method: "GET", url: `${NB}/export/e.json` });
    expect(exported.payload).toBe(text);
  });

  it("marking a variable secret empties it everywhere, as envForFile does, and keeps every value it took out", async () => {
    const hub = await hubWith({ "e.json": EXAMPLE });
    expect((await setSecret(hub, "e.json", { name: "baseUrl", value: "https://secret.example" })).statusCode).toBe(200);
    const data = envData(await onDisk(hub, "e.json"));
    for (const v of [...data.vars, ...data.profiles.flatMap((p: { vars: unknown[] }) => p.vars)]) {
      expect(v).toEqual({ key: "baseUrl", value: "", secret: true });
    }
    expect(envForFile(data)).toEqual(data);
    expect((await reveal(hub, "e.json", "baseUrl")).json().value).toBe("https://secret.example");
    expect((await reveal(hub, "e.json", "baseUrl", "httpbin")).json().value).toBe("https://httpbin.org");
    expect((await reveal(hub, "e.json", "baseUrl", "echo")).json().value).toBe("https://postman-echo.com");
  });

  it("exports an imported env exactly as Melaio's envForFile writes it", async () => {
    const hub = await hubWith({ "staging.json": STAGING });
    const res = await hub.app.inject({ method: "GET", url: `${NB}/export/staging.json` });
    expect(res.statusCode, res.body).toBe(200);
    expect(envData(res.payload)).toEqual(MELAIO_ENV_FOR_FILE["env/staging.json"]);
    expect(res.payload).toBe(asMelaioWrites(STAGING));
  });
});

describe("US-H1.4/AC3 importing an env with secret values", () => {
  it("moves them into the secret store and writes the file with them emptied; the response says how many", async () => {
    const hub = await hubWith();
    const res = await importBytes(hub.app, "staging.json", STAGING);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ kind: "env", secretsMoved: 4 });
    const text = await onDisk(hub, "staging.json");
    for (const s of STAGING_SECRETS) expect(text).not.toContain(s.value);
    expect(text).toBe(asMelaioWrites(STAGING));
    expect(res.json().version).toBe(sha256(text));
    expect((await secretRows(hub)).map(placeOf).sort()).toEqual(STAGING_SECRETS.map(placeOf).sort());
    for (const s of STAGING_SECRETS) {
      const r = await reveal(hub, "staging.json", s.name, s.profile || undefined);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().value).toBe(s.value);
    }
  });

  it("does the same for a multipart import and for a save that sends secret values", async () => {
    const hub = await hubWith({ "e.json": EXAMPLE });
    const multi = await importMultipart(hub.app, "staging.json", Buffer.from(STAGING));
    expect(multi.statusCode, multi.body).toBe(201);
    expect(multi.json()).toMatchObject({ secretsMoved: 4 });
    expect(await onDisk(hub, "staging.json")).toBe(asMelaioWrites(STAGING));

    const saved = await hub.app.inject({
      method: "PUT", url: `${NB}/notebooks/e.json`,
      headers: { "content-type": "application/json", "if-match": `"${sha256(EXAMPLE)}"` }, payload: STAGING,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ secretsMoved: 4, version: sha256(asMelaioWrites(STAGING)) });
    expect(await onDisk(hub, "e.json")).toBe(asMelaioWrites(STAGING));
    expect((await reveal(hub, "e.json", "password", "admin")).json().value).toBe("hunter2");
  });

  it("writes an env without secret values byte for byte and says 0 were moved", async () => {
    const hub = await hubWith();
    const res = await importBytes(hub.app, "e.json", EXAMPLE);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ secretsMoved: 0, version: sha256(EXAMPLE) });
    expect(await onDisk(hub, "e.json")).toBe(EXAMPLE);
    expect(await secretRows(hub)).toEqual([]);
  });
});

describe("US-H1.4/AC6 HUB_SECRET_KEY", () => {
  it("a restart with another key fails with a clear error; the right key reads the secrets again", async () => {
    const first = await startHub();
    await collection(first.app);
    expect((await importBytes(first.app, "staging.json", STAGING)).statusCode).toBe(201);
    await first.app.close();
    const other = Buffer.alloc(32, 9).toString("hex");
    await expect(startHub(first.dataDir, { keepDatabase: true, secretKey: other }))
      .rejects.toThrow(/HUB_SECRET_KEY is not the key this hub's secrets were stored with/);
    const again = await start(first.dataDir, { keepDatabase: true });
    const res = await reveal(again, "staging.json", "apiKey");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().value).toBe("sk-staging-123");
  });

  it("refuses to start without HUB_SECRET_KEY or with one that isn't 32 bytes", async () => {
    for (const secretKey of [undefined, "", "too-short", Buffer.alloc(16, 1).toString("hex")]) {
      await expect(startHub(undefined, { secretKey }), String(secretKey)).rejects.toThrow(/HUB_SECRET_KEY/);
    }
  });

  it("a stored value that doesn't open with the key gives an error, never garbage", async () => {
    const hub = await hubWith({ "staging.json": STAGING });
    const { db, t } = hub.app.store.database;
    const forged = new SecretCipher(Buffer.alloc(32, 9)).seal("garbage", "elsewhere");
    await db.update(t.envSecrets).set({ value: forged }).where(and(eq(t.envSecrets.profile, ""), eq(t.envSecrets.name, "apiKey")));
    const res = await reveal(hub, "staging.json", "apiKey");
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatch(/can't be decrypted/);
    expect(res.body).not.toContain("garbage");
  });
});
