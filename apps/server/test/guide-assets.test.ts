// US-H7.4 — images and files next to the pages: API-GUIDE-ASSET serves them from the guides folder (AC1), never from
// outside it (AC3), to whoever reads a page in their folder (AC4); API-GUIDE-ASSET-UPLOAD adds a pasted one next to its
// page (AC5). AC2 is the web app's: apps/web/src/portal/markdown.test.ts.
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Role } from "../src/auth/roles";
import { configFromEnv } from "../src/config";
import { addUser, collection, login, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("a screenshot")]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const A = "/api/workspaces/w/guide-assets";
const MB = 1024 * 1024;

let hub: Hub;
let outside: string | undefined;
afterEach(async () => {
  await hub?.close();
  if (outside) await rm(outside, { recursive: true, force: true });
  outside = undefined;
});

const admin: Send = (o) => hub.app.inject(o);
const guides = () => join(hub.dataDir, "w", "guides");

/** A file written straight into the guides folder, as a git pull would bring it. */
async function file(rel: string, bytes: string | Buffer): Promise<void> {
  const abs = join(guides(), ...rel.split("/"));
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

async function page(path: string): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
  expect(res.statusCode, res.body).toBe(201);
}

/** Workspace w with the pages guide/intro and top. */
async function start(options: StartOptions = {}): Promise<void> {
  hub = await startHub(undefined, options);
  await collection(hub.app);
  for (const p of ["guide/intro", "top"]) await page(p);
}

async function signedIn(email: string, role?: Role): Promise<Send> {
  const user = await addUser(hub, email, role);
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

const share = async (target: Record<string, string>, audience: string, groups?: string[]) => {
  const res = await admin({ method: "PUT", url: "/api/workspaces/w/audience", payload: { ...target, audience, ...(groups ? { groups } : {}) } });
  expect(res.statusCode, res.body).toBe(200);
};

const get = (path: string, send: Send = admin) => send({ method: "GET", url: `${A}/${path}` });
const upload = (pagePath: string, name: string, bytes: Buffer | string, send: Send = admin, type = "image/png") =>
  send({ method: "POST", url: `${A}?page=${encodeURIComponent(pagePath)}&name=${encodeURIComponent(name)}`, headers: { "content-type": type }, payload: bytes });
const urlOf = (path: string) => path.split("/").map(encodeURIComponent).join("/");

describe("US-H7.4/AC1 API-GUIDE-ASSET", () => {
  it("returns a file of the guides folder by its relative path, with its content type", async () => {
    await start();
    const types: Record<string, string> = {
      "guide/img/shot.png": "image/png", "a.jpg": "image/jpeg", "b.JPEG": "image/jpeg", "c.gif": "image/gif", "d.webp": "image/webp",
      "assets/x.svg": "image/svg+xml", "files/spec.pdf": "application/pdf", "guide/Ảnh chụp.png": "image/png",
    };
    for (const path of Object.keys(types)) await file(path, path.endsWith(".svg") ? SVG : PNG);
    for (const [path, type] of Object.entries(types)) {
      const res = await get(urlOf(path));
      expect(res.statusCode, `${path}: ${res.body}`).toBe(200);
      expect(res.headers["content-type"], path).toBe(type);
      expect(res.rawPayload.equals(path.endsWith(".svg") ? Buffer.from(SVG) : PNG), path).toBe(true);
      expect(res.headers["x-api-id"]).toBe("API-GUIDE-ASSET");
    }
  });

  it("answers 404 for any other type, a page, and a file that isn't there", async () => {
    await start();
    const others = ["notes.txt", "page.html", "app.js", "data.json", "shot.png.exe", "noext", "guide/run.sh"];
    for (const name of others) await file(name, "x");
    for (const name of [...others, "guide/intro.md", "missing.png", "guide/img/none.svg"]) {
      expect((await get(name)).statusCode, name).toBe(404);
    }
  });

  it("serves with an ETag and Cache-Control: private, and answers 304 while it is unchanged", async () => {
    await start();
    await file("guide/img/shot.png", PNG);
    const first = await get("guide/img/shot.png");
    expect(first.headers["cache-control"]).toBe("private, no-cache");
    const tag = String(first.headers.etag);
    expect(tag).toMatch(/^"[0-9a-f]+"$/);
    const again = await admin({ method: "GET", url: `${A}/guide/img/shot.png`, headers: { "if-none-match": tag } });
    expect(again.statusCode).toBe(304);
    await file("guide/img/shot.png", Buffer.concat([PNG, Buffer.from("!")]));
    const changed = await admin({ method: "GET", url: `${A}/guide/img/shot.png`, headers: { "if-none-match": tag } });
    expect(changed.statusCode).toBe(200);
    expect(changed.headers.etag).not.toBe(tag);
  });
});

describe("US-H7.4/AC3 nothing outside the guides folder", () => {
  it("a path with .., an absolute path, a dot segment or a hidden name answers 400", async () => {
    await start();
    await file("guide/img/shot.png", PNG);
    await writeFile(join(hub.dataDir, "w", "secret.png"), PNG);
    const bad = [
      "..%2Fsecret.png", "guide%2F..%2F..%2Fsecret.png", "guide/img%2F..%2F..%2F..%2Fsecret.png", "guide%2F..%2Fguide%2Fimg%2Fshot.png",
      "%2Fetc%2Fsecret.png", "C%3A%5Csecret.png", "guide%5C..%5C..%5Csecret.png", "guide%2F.%2Fimg%2Fshot.png", "guide%2F%2Fimg%2Fshot.png",
      ".beepost-hub%2Fx.png", "guide/.hidden.png",
    ];
    for (const path of bad) expect((await get(path)).statusCode, path).toBe(400);
    expect((await get("guide/img/shot.png")).statusCode).toBe(200);
  });

  it("a symbolic link out of the folder answers 400; one that stays inside it is followed", async () => {
    await start();
    outside = await mkdtemp(join(tmpdir(), "beepost-out-"));
    await writeFile(join(outside, "secret.png"), PNG);
    await file("guide/img/shot.png", PNG);
    await symlink(outside, join(guides(), "out"));
    await symlink(join(outside, "secret.png"), join(guides(), "evil.png"));
    await symlink(join(guides(), "guide", "img", "shot.png"), join(guides(), "same.png"));
    expect((await get("out/secret.png")).statusCode).toBe(400);
    expect((await get("evil.png")).statusCode).toBe(400);
    const same = await get("same.png");
    expect(same.statusCode, same.body).toBe(200);
    expect(same.rawPayload.equals(PNG)).toBe(true);
  });
});

describe("US-H7.4/AC4 who reads an asset", () => {
  it("whoever reads a page in its folder reads it; anyone else gets 404", async () => {
    await start({ publicDocs: true });
    for (const p of ["partners/intro", "internal/plan"]) await page(p);
    await file("partners/img/p.png", PNG);
    await file("partners/diagram.svg", SVG);
    await file("internal/i.png", PNG);
    const g = await admin({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
    expect(g.statusCode, g.body).toBe(201);
    const reader = await signedIn("pat@hub.test");
    expect((await admin({ method: "PUT", url: `/api/groups/${g.json().id}/members/pat@hub.test` })).statusCode).toBe(200);
    await share({ folder: "partners" }, "groups", [g.json().id]);

    // partners/img holds no page: its readers are those of partners.
    expect((await get("partners/img/p.png", reader)).statusCode).toBe(200);
    expect((await get("partners/diagram.svg", reader)).statusCode).toBe(200);
    // internal is members' only: the 404 of a file that isn't there.
    expect((await get("internal/i.png", reader)).statusCode).toBe(404);
    expect((await get("internal/none.png", reader)).statusCode).toBe(404);
    // One page of internal shared with them is a page in its folder.
    await share({ page: "internal/plan" }, "groups", [g.json().id]);
    expect((await get("internal/i.png", reader)).statusCode).toBe(200);

    const viewer = await signedIn("vic@hub.test", "viewer");
    expect((await get("internal/i.png", viewer)).statusCode).toBe(200);
    const stranger = await signedIn("sam@hub.test");
    expect((await get("partners/img/p.png", stranger)).statusCode).toBe(404);
  });

  it("SVG is served with CSP sandbox and nosniff; a public folder's files may be cached by anyone", async () => {
    await start({ publicDocs: true });
    await page("pub/home");
    await file("guide/x.svg", SVG);
    await file("guide/x.png", PNG);
    await file("pub/img/p.png", PNG);
    const svg = await get("guide/x.svg");
    expect(svg.statusCode).toBe(200);
    expect(svg.headers["content-security-policy"]).toBe("sandbox");
    expect(svg.headers["x-content-type-options"]).toBe("nosniff");
    const png = await get("guide/x.png");
    expect(png.headers["x-content-type-options"]).toBe("nosniff");
    expect(png.headers["content-security-policy"]).toBeUndefined();
    expect((await get("pub/img/p.png")).headers["cache-control"]).toBe("private, no-cache");
    await share({ folder: "pub" }, "public");
    expect((await get("pub/img/p.png")).headers["cache-control"]).toBe("public, no-cache");
    expect((await get("guide/x.png")).headers["cache-control"]).toBe("private, no-cache");
  });
});

describe("US-H7.4/AC5 API-GUIDE-ASSET-UPLOAD", () => {
  it("an editor's image goes to assets/ next to the page, under a free name, and answers its link", async () => {
    await start();
    const editor = await signedIn("ed@hub.test", "editor");
    const first = await upload("guide/intro", "shot.png", PNG, editor);
    expect(first.statusCode, first.body).toBe(201);
    expect(first.headers["x-api-id"]).toBe("API-GUIDE-ASSET-UPLOAD");
    expect(first.json()).toEqual({ path: "guide/assets/shot.png", link: "assets/shot.png" });
    expect((await readFile(join(guides(), "guide", "assets", "shot.png"))).equals(PNG)).toBe(true);
    expect((await upload("guide/intro", "shot.png", PNG, editor)).json()).toEqual({ path: "guide/assets/shot-2.png", link: "assets/shot-2.png" });
    expect((await upload("top", "Screen Shot.png", PNG, editor)).json()).toEqual({ path: "assets/Screen Shot.png", link: "assets/Screen%20Shot.png" });
    const svg = await upload("top", "logo.svg", SVG, editor, "image/svg+xml");
    expect(svg.statusCode, svg.body).toBe(201);
    const pdf = await upload("guide/intro", "spec.pdf", "%PDF-1.7", editor, "application/pdf");
    expect(pdf.json()).toEqual({ path: "guide/assets/spec.pdf", link: "assets/spec.pdf" });
    // A path in the name is dropped: only the file's own name counts.
    expect((await upload("guide/intro", "../../evil.png", PNG, editor)).json().path).toBe("guide/assets/evil.png");

    const back = await get("guide/assets/shot.png", editor);
    expect(back.statusCode).toBe(200);
    expect(back.rawPayload.equals(PNG)).toBe(true);
  });

  it("needs the editor role, an image or a PDF, a file name and a page that exists", async () => {
    await start();
    const viewer = await signedIn("vic@hub.test", "viewer");
    expect((await upload("guide/intro", "shot.png", PNG, viewer)).statusCode).toBe(403);
    expect((await upload("guide/intro", "notes.txt", PNG)).statusCode).toBe(415);
    expect((await upload("guide/intro", "shot.png", "<html></html>", admin, "text/html")).statusCode).toBe(415);
    expect((await upload("guide/nope", "shot.png", PNG)).statusCode).toBe(404);
    expect((await upload("../x", "shot.png", PNG)).statusCode).toBe(400);
    expect((await upload("guide/intro", "", PNG)).statusCode).toBe(400);
    expect((await upload("guide/intro", "shot.png", Buffer.alloc(0))).statusCode).toBe(400);
  });

  it("takes up to HUB_ASSET_MAX_MB, 5 by default; beyond it answers 413", async () => {
    expect(configFromEnv({}).assetMaxBytes).toBe(5 * MB);
    expect(configFromEnv({ HUB_ASSET_MAX_MB: "2" }).assetMaxBytes).toBe(2 * MB);
    await start();
    expect((await upload("top", "big.png", Buffer.alloc(5 * MB, 1))).statusCode).toBe(201);
    expect((await upload("top", "bigger.png", Buffer.alloc(5 * MB + 1, 1))).statusCode).toBe(413);
  });

  it("a hub's own limit is its limit", async () => {
    await start({ assetMaxBytes: 1024 });
    expect((await upload("top", "a.png", Buffer.alloc(1024, 1))).statusCode).toBe(201);
    expect((await upload("top", "b.png", Buffer.alloc(1025, 1))).statusCode).toBe(413);
  });
});
