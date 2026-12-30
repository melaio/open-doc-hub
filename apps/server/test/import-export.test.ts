// US-H1.2/AC2, AC3, AC4 — import validates with packages/format and writes the bytes unchanged; export returns them.
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { editBeepostData, envForFile, notebookSchema } from "@beepost-hub/format";
import { collection, filesUnder, fixtures, GOLDEN, importBytes, importMultipart, invalid, NB, sha256, startHub, type Hub } from "./hub";

let hub: Hub;
beforeEach(async () => { hub = await startHub(); await collection(hub.app); });
afterEach(async () => { await hub.close(); });

const ALL = fixtures().map((f) => [f.file, readFileSync(f.path)] as const);
/** The fixtures that hold secret values: US-H1.4/AC3 moves them to the secret store, the file keeps them empty. */
const SECRETS_MOVED = new Set(["env/staging.json"]);
/** The bytes the hub keeps of a fixture: all of them, except an env's secret values, emptied as Melaio's envForFile does. */
const kept = (file: string, bytes: Buffer): Buffer =>
  SECRETS_MOVED.has(file) ? Buffer.from(editBeepostData(bytes.toString("utf8"), (d) => envForFile(d) as Record<string, unknown>)) : bytes;
const onDisk = (file: string) => readFile(join(hub.dataDir, "w", "c", ...file.split("/")));
const rows = () => hub.app.store.database.db.select().from(hub.app.store.database.t.notebooks);

/** Valid JSON that JSON.stringify would write differently: CRLF, odd spacing, \u escapes, non-ASCII, `\/`. */
const ODD = Buffer.from(
  '{"format":"melaio.notebook",  "version":1,"kind":"request","name":"Caf\\u00e9 \u2615 ünïcode",\r\n' +
  '  "cells":[ {"kind":"markdown","text":"# Odd\\r\\n"},{"kind":"beepost","variant":"request","data":{"method":"GET","url":"https:\\/\\/example.com"}} ]\t}\r\n',
);

describe("US-H1.2/AC2 importing a Melaio notebook", () => {
  it("checks that the fixtures are there", () => {
    expect(ALL.length).toBeGreaterThanOrEqual(10);
  });

  it.each(ALL)("imports %s (raw JSON) unchanged but for an env's secret values (US-H1.4/AC3), with id repo:<file> and a version tag", async (file, bytes) => {
    const res = await importBytes(hub.app, file, bytes);
    const want = kept(file, bytes);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers["x-api-id"]).toBe("API-NOTEBOOK-IMPORT");
    expect(res.json()).toMatchObject({ id: `repo:${file}`, file, version: sha256(want) });
    expect(Buffer.from(await onDisk(file)).equals(want)).toBe(true);
    expect((await rows()).map((r) => [r.path, r.sha])).toEqual([[file, sha256(want)]]);
  });

  it("imports a multipart file under its filename", async () => {
    const bytes = readFileSync(fixtures().find((f) => f.file === "example-post.json")!.path);
    const res = await importMultipart(hub.app, "example-post.json", bytes);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ id: "repo:example-post.json", version: sha256(bytes) });
    expect(Buffer.from(await onDisk("example-post.json")).equals(bytes)).toBe(true);
  });

  it("refuses to import over an existing notebook (409) and keeps it", async () => {
    const [file, bytes] = ALL[0];
    await importBytes(hub.app, file, bytes);
    const again = await importBytes(hub.app, file, ODD);
    expect(again.statusCode).toBe(409);
    expect(Buffer.from(await onDisk(file)).equals(bytes)).toBe(true);
  });
});

describe("US-H1.2/AC3 an invalid notebook", () => {
  const melaio = JSON.parse(readFileSync(join(GOLDEN, "errors.json"), "utf8")) as Record<string, string>;
  const cases = Object.entries(invalid()).filter(([name]) => melaio[name] !== "accepted");

  it.each(cases)("rejects '%s' with 422 and packages/format's message; nothing is written", async (name, value) => {
    const parsed = notebookSchema.safeParse(value);
    expect(parsed.success).toBe(false);
    const message = parsed.error!.issues[0].message;
    expect(message).toBe(melaio[name]);

    for (const res of [
      await importBytes(hub.app, "bad.json", JSON.stringify(value)),
      await importMultipart(hub.app, "bad.json", Buffer.from(JSON.stringify(value))),
    ]) {
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().error).toBe(message);
    }
    expect(readdirSync(join(hub.dataDir, "w", "c"))).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("rejects text that is not JSON with 422; nothing is written", async () => {
    const res = await importBytes(hub.app, "bad.json", "{ not json");
    expect(res.statusCode).toBe(422);
    expect(await filesUnder(hub.dataDir)).toEqual([]);
  });
});

describe("US-H1.2/AC4 exporting a notebook", () => {
  it.each(ALL)("exports %s byte-identical to the file the hub kept (US-H1.4/AC3), as application/json", async (file, bytes) => {
    await importBytes(hub.app, file, bytes);
    const want = kept(file, bytes);
    const res = await hub.app.inject({ method: "GET", url: `${NB}/export/${file}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-NOTEBOOK-EXPORT");
    expect(res.headers["content-type"]).toBe("application/json");
    expect(res.headers.etag).toBe(`"${sha256(want)}"`);
    expect(res.rawPayload.equals(want)).toBe(true);
  });

  it("keeps bytes JSON.stringify would change (CRLF, spacing, escapes, non-ASCII), raw and multipart", async () => {
    expect(notebookSchema.safeParse(JSON.parse(ODD.toString("utf8"))).success).toBe(true);
    expect((await importBytes(hub.app, "odd.json", ODD)).statusCode).toBe(201);
    expect((await importMultipart(hub.app, "odd-multipart.json", ODD)).statusCode).toBe(201);
    for (const file of ["odd.json", "odd-multipart.json"]) {
      const res = await hub.app.inject({ method: "GET", url: `${NB}/export/${file}` });
      expect(res.rawPayload.equals(ODD)).toBe(true);
    }
  });

  it("answers 404 for a notebook that isn't there", async () => {
    expect((await hub.app.inject({ method: "GET", url: `${NB}/export/nope.json` })).statusCode).toBe(404);
  });
});
