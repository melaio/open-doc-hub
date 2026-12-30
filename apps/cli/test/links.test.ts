// US-H9.2/AC4 — beepost links against a stand-in hub: each broken link a line and exit 1, none exit 0, a refused token or
// a missing argument exit 2 without printing the token.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { links } from "../src/links";

const TOKEN = "bph_test_token";
let report: unknown;
let server: Server;
let hub = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: "unknown token" }));
      return;
    }
    if (req.url !== "/api/workspaces/acme/link-report") {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "no workspace" }));
      return;
    }
    res.end(JSON.stringify(report));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((done) => server.close(() => done())));

async function run(argv: string[], token = TOKEN) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await links(argv, { env: { BEEPOST_TOKEN: token }, cwd: ".", out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

describe("US-H9.2 beepost links", () => {
  it("AC4: prints each broken link and exits 1", async () => {
    report = { checked: 4, pages: [{ path: "start/install", title: "Install", links: ["missing.md", "api:GET /nope"] }] };
    const r = await run(["--hub", hub, "--workspace", "acme"]);
    expect(r.code).toBe(1);
    expect(r.out).toEqual(["start/install: missing.md", "start/install: api:GET /nope", "2 broken links in 1 of 4 pages"]);
  });

  it("AC4: exits 0 when no link is broken", async () => {
    report = { checked: 4, pages: [] };
    const r = await run([`--hub=${hub}`, "--workspace=acme"]);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(["No broken link in 4 pages"]);
  });

  it("AC4: a refused token, an unknown workspace or a missing argument exits 2 without the token", async () => {
    const refused = await run(["--hub", hub, "--workspace", "acme"], "wrong_token");
    expect(refused.code).toBe(2);
    expect(refused.err.join("\n")).toMatch(/refused BEEPOST_TOKEN \(401\)/);
    expect(refused.err.join("\n")).not.toContain("wrong_token");
    expect((await run(["--hub", hub, "--workspace", "other"])).code).toBe(2);
    expect((await run(["--hub", hub])).code).toBe(2);
    expect((await run(["--workspace", "acme"], "")).code).toBe(2);
  });

  it("AC4: a hub that can't be reached exits 2 without the token", async () => {
    const r = await run(["--hub", "http://127.0.0.1:1", "--workspace", "acme"]);
    expect(r.code).toBe(2);
    expect(r.err.join("\n")).toMatch(/can't reach the hub/);
    expect(r.err.join("\n")).not.toContain(TOKEN);
  });
});
