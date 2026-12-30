// US-H6.2/AC1–AC5 — comment threads on selected text: created with an anchor, found again after the page is edited,
// outdated when the text is gone, and in one doc cell on a notebook.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { locateQuote, plainOf } from "@beepost-hub/format";
import { collection, importBytes, NB, startHub, type Hub } from "./hub";

const C = "/api/workspaces/w/comments";
const specOf = (about: string): string => [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "  description: Money in and out.", "paths:", "  /invoices:", "    get:",
  "      tags: [Invoices]", `      description: ${about}`, "      responses:", '        "200":', "          description: OK", "",
].join("\n");

type Target = Record<string, string>;
interface Anchor { quote: string; prefix: string; suffix: string; offset: number; cell?: number }
interface Thread { id: string; state: string; anchor: Anchor | null; comments: { text: string }[] }

let hub: Hub;

const guideTarget = (path: string): Target => ({ kind: "guide", path });

/** Creates or rewrites a guide page. */
async function save(path: string, body: string): Promise<Target> {
  const url = `/api/workspaces/w/guides/${path}`;
  const had = await hub.app.inject({ method: "GET", url });
  const tag: Record<string, string> = had.statusCode === 200 ? { "if-match": String(had.headers.etag) } : { "if-none-match": "*" };
  const res = await hub.app.inject({ method: "PUT", url, headers: { "content-type": "text/markdown", ...tag }, payload: `---\ntitle: A page\n---\n${body}\n` });
  expect([200, 201], res.body).toContain(res.statusCode);
  return guideTarget(path);
}

const docCell = (text: string) => ({ kind: "markdown", text });
const request = { kind: "beepost", variant: "request", data: { method: "GET", url: "{{baseUrl}}/get" } };
const notebook = (cells: unknown[]): string => JSON.stringify({ format: "melaio.notebook", version: 1, kind: "request", name: "A request", cells });

async function saveNotebook(file: string, cells: unknown[]): Promise<void> {
  const url = `${NB}/notebooks/${file}`;
  const had = await hub.app.inject({ method: "GET", url });
  const res = await hub.app.inject({
    method: "PUT", url, headers: { "content-type": "application/json", "if-match": String(had.headers.etag) }, payload: notebook(cells),
  });
  expect(res.statusCode, res.body).toBe(200);
}

async function applySpec(about: string): Promise<void> {
  const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/api/openapi/apply", payload: { text: specOf(about) } });
  expect(res.statusCode, res.body).toBe(200);
}

/** The anchor of `passage`'s `quote` in the plain text of `markdown`, with 12 characters around it. */
function anchorIn(markdown: string, quote: string, passage = quote): Anchor {
  const text = plainOf(markdown);
  const offset = text.indexOf(passage) + passage.indexOf(quote);
  expect(text.slice(offset, offset + quote.length)).toBe(quote);
  const end = offset + quote.length;
  return { quote, prefix: text.slice(Math.max(0, offset - 12), offset), suffix: text.slice(end, end + 12), offset };
}

const post = (payload: Record<string, unknown>) => hub.app.inject({ method: "POST", url: C, payload: { text: "still true?", ...payload } });

async function posted(target: Target, anchor: Anchor): Promise<string> {
  const res = await post({ target, anchor });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().thread;
}

async function threads(target: Target): Promise<Thread[]> {
  const res = await hub.app.inject({ method: "GET", url: `${C}?${new URLSearchParams(target).toString()}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().threads;
}

beforeAll(async () => {
  hub = await startHub(undefined, { commentRateLimit: 10_000 });
  await collection(hub.app);
  const api = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "api" } });
  expect(api.statusCode, api.body).toBe(201);
  await applySpec("List every invoice.");
});
afterAll(() => hub.close());

describe("US-H6.2/AC1 API-COMMENT-CREATE with an anchor", () => {
  const body = "# Start\n\nInstall the **CLI** first, then [log in](https://example.test).";

  it("stores it, beside whole-page threads", async () => {
    const target = await save("ac1/stored", body);
    const anchor = anchorIn(body, "then log in");
    const id = await posted(target, anchor);
    expect((await post({ target })).statusCode).toBe(201);
    const list = await threads(target);
    expect(list[0]).toMatchObject({ id, state: "open", anchor });
    expect(list[1]).toMatchObject({ state: "open", anchor: null });
  });

  it("corrects a wrong offset", async () => {
    const target = await save("ac1/offset", body);
    const anchor = anchorIn(body, "then log in");
    await posted(target, { ...anchor, offset: 0 });
    expect((await threads(target))[0]!.anchor).toEqual(anchor);
  });

  it("works on an API and an endpoint, not on a tag folder", async () => {
    const at = (quote: string): Anchor => ({ quote, prefix: "", suffix: "", offset: 0 });
    const overview = { kind: "apiref", api: "api" };
    await posted(overview, at("Money in and out."));
    expect((await threads(overview))[0]!.anchor!.offset).toBeGreaterThan(0);
    const endpoint = { ...overview, endpoint: "GET /invoices" };
    await posted(endpoint, at("every invoice"));
    expect((await threads(endpoint))[0]).toMatchObject({ state: "open", anchor: { quote: "every invoice" } });
    expect((await post({ target: { ...overview, tag: "Invoices" }, anchor: at("Invoices") })).statusCode).toBe(400);
  });

  it("refuses a quote that is not in the plain text, and a malformed anchor", async () => {
    const target = await save("ac1/refused", body);
    const anchor = anchorIn(body, "then log in");
    for (const bad of [
      { ...anchor, quote: "then log out" },
      // As the Markdown writes it, not as a reader sees it.
      { ...anchor, quote: "the **CLI** first" },
      { ...anchor, quote: " " }, { ...anchor, quote: 7 }, { ...anchor, prefix: undefined }, { ...anchor, suffix: undefined },
      { ...anchor, offset: undefined }, { ...anchor, offset: -1 }, { ...anchor, offset: 1.5 }, { ...anchor, prefix: "x".repeat(201) },
      { ...anchor, cell: 0 }, "then log in", {},
    ]) expect((await post({ target, anchor: bad })).statusCode, JSON.stringify(bad)).toBe(400);
    expect(await threads(target)).toEqual([]);
    const id = await posted(target, anchor);
    expect((await post({ thread: id, anchor })).statusCode).toBe(400);
  });
});

describe("US-H6.2/AC2 after an edit", () => {
  it("lists the thread at its quote's new offset", async () => {
    const before = "The token lasts one hour.";
    const target = await save("ac2/moved", before);
    const anchor = anchorIn(before, "lasts one hour");
    const id = await posted(target, anchor);
    const after = "# Tokens\n\nAsk for one first. A session token lasts one hour, no more.";
    await save("ac2/moved", after);
    const offset = plainOf(after).indexOf("lasts one hour");
    expect(offset).not.toBe(anchor.offset);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor: { ...anchor, offset } }]);
  });

  it("follows an endpoint's description through an OpenAPI re-sync", async () => {
    const target = { kind: "apiref", api: "api", endpoint: "GET /invoices" };
    const id = await posted(target, { quote: "every invoice", prefix: "List ", suffix: ".", offset: 0 });
    const find = async () => (await threads(target)).find((t) => t.id === id)!;
    const was = (await find()).anchor!.offset;
    await applySpec("For the signed-in account. List every invoice.");
    expect(await find()).toMatchObject({ state: "open", anchor: { offset: was + "For the signed-in account. ".length } });
  });
});

describe("US-H6.2/AC3 a repeated quote", () => {
  it("takes the occurrence with the same text around it", async () => {
    const before = "The key opens the door. Keep the key safe. A lost key is replaced.";
    const target = await save("ac3/context", before);
    const anchor = anchorIn(before, "key", "Keep the key safe");
    await posted(target, anchor);
    // The old offset is now nearest to the first "key".
    const after = `A key is a secret. Another key is not. ${before}`;
    await save("ac3/context", after);
    expect((await threads(target))[0]!.anchor!.offset).toBe(after.indexOf("Keep the key safe") + "Keep the ".length);
  });

  it("takes the nearest to the old offset when the text around them says nothing", () => {
    const at = (offset: number) => locateQuote("ab ab ab ab", { quote: "ab", prefix: "", suffix: "", offset });
    expect([0, 4, 5, 100].map(at)).toEqual([0, 3, 6, 9]);
  });

  it("looks near the place the last save stored, not the first one", async () => {
    const target = await save("ac3/stored", "key one");
    await posted(target, { quote: "key", prefix: "", suffix: "", offset: 0 });
    await save("ac3/stored", "A long sentence that comes first, then key.");
    const last = "key. A long sentence that comes first, then key.";
    await save("ac3/stored", last);
    expect((await threads(target))[0]!.anchor!.offset).toBe(last.lastIndexOf("key"));
  });
});

describe("US-H6.2/AC4 a quote that is gone", () => {
  it("makes the thread outdated with its original quote, and open again when the text is back", async () => {
    const before = "Refunds take five days. Ask support for more.";
    const target = await save("ac4/gone", before);
    const anchor = anchorIn(before, "five days");
    const id = await posted(target, anchor);
    await save("ac4/gone", "Refunds take a week. Ask support for more.");
    expect(await threads(target)).toMatchObject([{ id, state: "outdated", anchor, comments: [{ text: "still true?" }] }]);
    // Another save while it is gone changes nothing.
    await save("ac4/gone", "Refunds are slow.");
    expect(await threads(target)).toMatchObject([{ id, state: "outdated", anchor }]);
    await save("ac4/gone", before);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor }]);
  });
});

describe("US-H6.2/AC5 on a notebook", () => {
  const first = "# Echo\n\nSends a GET and reads the answer.";
  const second = "The answer holds the query string.";
  const file = "anchored.json";
  const target = { kind: "notebook", collection: "c", file };
  const anchor: Anchor = { ...anchorIn(second, "query string"), cell: 2 };

  beforeAll(async () => {
    const res = await importBytes(hub.app, file, notebook([docCell(first), request, docCell(second)]));
    expect(res.statusCode, res.body).toBe(201);
  });

  it("refuses a selection across cells, and an anchor that names no doc cell", async () => {
    const across = { ...anchor, quote: "reads the answer. The answer holds" };
    for (const bad of [
      { ...across, cell: 0 }, { ...across, cell: 2 }, { ...across, cell: [0, 2] }, { ...anchor, cell: undefined },
      // The request, a cell that isn't there, and a doc cell without that text.
      { ...anchor, cell: 1 }, { ...anchor, cell: 9 }, { ...anchor, cell: 0 },
    ]) expect((await post({ target, anchor: bad })).statusCode, JSON.stringify(bad)).toBe(400);
    expect(await threads(target)).toEqual([]);
  });

  it("works within the named cell's text", async () => {
    const id = await posted(target, anchor);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor }]);
    const edited = `Since v2: ${second}`;
    await saveNotebook(file, [docCell(first), request, docCell(edited)]);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor: { cell: 2, offset: edited.indexOf("query string") } }]);
    // The same words in another cell are another passage.
    await saveNotebook(file, [docCell(`${first} No query string here.`), request, docCell("Nothing.")]);
    expect(await threads(target)).toMatchObject([{ id, state: "outdated", anchor: { quote: "query string", cell: 2 } }]);
    await saveNotebook(file, [docCell(first), request, docCell(second)]);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor }]);
    // A cell added above shifts the named one.
    await saveNotebook(file, [docCell("New."), docCell(first), request, docCell(second)]);
    expect(await threads(target)).toMatchObject([{ id, state: "open", anchor: { ...anchor, cell: 3 } }]);
  });
});
