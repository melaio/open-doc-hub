// US-H1.2/AC5 — saving with If-Match: the current tag writes and returns a new one; a stale tag is a 409.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { editName } from "@beepost-hub/format";
import { collection, fixture, importBytes, NB, sha256, startHub, type Hub } from "./hub";

let hub: Hub;
const FILE = "example-get.json";
const original = fixture(FILE);
const edited = editName(original, "Renamed in the hub");
const onDisk = () => readFile(join(hub.dataDir, "w", "c", FILE), "utf8");
const save = (text: string, ifMatch?: string) =>
  hub.app.inject({
    method: "PUT",
    url: `${NB}/notebooks/${FILE}`,
    headers: { "content-type": "application/json", ...(ifMatch !== undefined ? { "if-match": ifMatch } : {}) },
    payload: text,
  });

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  expect((await importBytes(hub.app, FILE, original)).statusCode).toBe(201);
});
afterEach(async () => { await hub.close(); });

describe("US-H1.2/AC5 saving an edit", () => {
  it("with the current tag writes the file and returns a new tag", async () => {
    expect(edited).not.toBe(original);
    const res = await save(edited, `"${sha256(original)}"`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-NOTEBOOK-SAVE");
    expect(res.json().version).toBe(sha256(edited));
    expect(res.headers.etag).toBe(`"${sha256(edited)}"`);
    expect(await onDisk()).toBe(edited);
    const { db, t } = hub.app.store.database;
    expect((await db.select().from(t.notebooks)).map((r) => [r.sha, r.name])).toEqual([[sha256(edited), "Renamed in the hub"]]);
  });

  it("with a tag that is no longer current returns 409 and leaves the file unchanged", async () => {
    const stale = `"${sha256(original)}"`;
    expect((await save(edited, stale)).statusCode).toBe(200);
    const res = await save(original, stale);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().version).toBe(sha256(edited));
    expect(await onDisk()).toBe(edited);
    const { db, t } = hub.app.store.database;
    expect((await db.select().from(t.notebooks)).map((r) => r.sha)).toEqual([sha256(edited)]);
  });

  it("lets one of two saves on the same tag win; the other gets 409", async () => {
    const tag = sha256(original);
    const other = editName(original, "Other edit");
    const answers = await Promise.all([save(edited, tag), save(other, tag)]);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const winner = answers[0].statusCode === 200 ? edited : other;
    expect(await onDisk()).toBe(winner);
  });

  it("accepts a bare tag; refuses a save without If-Match (428) or with an invalid notebook (422)", async () => {
    expect((await save(edited)).statusCode).toBe(428);
    const bad = await save('{"format":"melaio.notebook","version":2}', sha256(original));
    expect(bad.statusCode).toBe(422);
    expect(await onDisk()).toBe(original);
    expect((await save(edited, sha256(original))).statusCode).toBe(200);
  });

  it("writes atomically: no temp file is left in the folder", async () => {
    await save(edited, sha256(original));
    await save(original, sha256(edited));
    expect(await readdir(join(hub.dataDir, "w", "c"))).toEqual([FILE]);
  });
});
