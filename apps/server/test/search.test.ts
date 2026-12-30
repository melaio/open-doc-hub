// US-H2.5 — search ranking, highlights, scopes, prefixes, permissions, freshness and the 20 000-section benchmark.
// The same file runs on SQLite and Postgres: startHub uses HUB_DATABASE_URL when it is set.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, login, startHub, withSession, type Hub, type Send, type Session } from "./hub";

const GUIDE = (title: string, body: string) => `---\ntitle: ${title}\n---\n${body}`;
const MD = { "content-type": "text/markdown" };
const SPEC = `openapi: 3.0.3
info:
  title: Refunds API
  version: "1"
paths:
  /v1/refunds:
    post:
      tags: [Refunds]
      summary: Create a refund
      description: Reverse a chargeback payment.
      parameters:
        - name: idempotencyKey
          in: header
          required: true
          schema: { type: string }
      responses:
        "201": { description: Refund created }
`;
const NOTEBOOK = {
  format: "melaio.notebook", version: 1, kind: "request", name: "Chargeback flow",
  cells: [
    { kind: "markdown", text: "Reverses a chargeback payment." },
    { kind: "beepost", variant: "request", data: { method: "POST", url: "{{baseUrl}}/v1/chargebacks", params: [], headers: [], body: { mode: "none", text: "", form: [] }, auth: { type: "none" }, pre: "", post: "" } },
  ],
};

let hub: Hub;
let viewer: Session;
const as = (s: Session): Send => (o) => hub.raw(withSession(s, o));
const ask = (send: Send, q: string, extra = "") => send({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}${extra}` });
const guide = (ws: string, path: string, text: string) =>
  hub.app.inject({ method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { ...MD, "if-none-match": "*" }, payload: text });
const importIn = (ws: string, col: string, file: string, nb: unknown) =>
  hub.app.inject({ method: "POST", url: `/api/workspaces/${ws}/collections/${col}/notebooks?file=${encodeURIComponent(file)}`, headers: { "content-type": "application/json" }, payload: JSON.stringify(nb) });

beforeAll(async () => {
  hub = await startHub();
  await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "w" } });
  await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "pay" } });
  await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "w2" } });
  await guide("w", "billing/refunds", GUIDE("Refund policy", "Refunds are issued within 5 days.\n\n## Chargebacks\n\nA chargeback reverses a payment.\n\n## Refund states\n\nPending and settled.\n"));
  await guide("w", "getting-started/install", GUIDE("Install the SDK", "Install it.\n\n## Install\n\n### With npm\n\nnpm i\n"));
  await guide("w2", "secret/keys", GUIDE("Zanzibar notes", "zanzibarium is the secret word.\n"));
  const applied = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/pay/openapi/apply", payload: { text: SPEC } });
  if (applied.statusCode !== 200) throw new Error(applied.body);
  const imported = await importIn("w", "pay", "chargeback.json", NOTEBOOK);
  if (imported.statusCode !== 201) throw new Error(imported.body);
  await addUser(hub, "viewer@hub.test", "viewer", "w");
  viewer = await login(hub.raw, "viewer@hub.test", "viewer@hub.test-password");
  // US-H2.5: the bodies below ask as the admin through hub.raw; a viewer's session overrides it (as(viewer)).
  hub.raw = (opts) => hub.app.inject(opts);
});
afterAll(() => hub.close());

describe("US-H2.5/AC2 groups, counts and highlights", () => {
  it("groups by kind with a count, and highlights the title, snippet and breadcrumb", async () => {
    const res = await ask(hub.raw, "refund");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SEARCH-QUERY");
    const body = res.json();
    expect(body.groups.map((g: { kind: string }) => g.kind)).toEqual(["guide", "endpoint", "notebook"]);
    const guides = body.groups[0];
    expect(guides.count).toBeGreaterThan(0);
    expect(guides.hits[0].title).toBe("Refund policy");
    expect(guides.hits[0].titleHtml).toContain("<mark>");
    const endpoint = body.groups[1].hits.find((h: { method?: string }) => h.method === "POST");
    expect(endpoint.path).toBe("/v1/refunds");
    expect(endpoint.breadcrumbHtml).toContain("API Reference");
    expect(endpoint.preview.parameters[0].name).toBe("idempotencyKey");
    expect(body.total).toBe(body.groups.reduce((n: number, g: { count: number }) => n + g.count, 0));
  });
});

describe("US-H2.5/AC3 where the content is found", () => {
  it("indexes guides per heading section with the anchor the page uses", async () => {
    const body = (await ask(hub.raw, "chargeback")).json();
    const hit = body.groups[0].hits.find((h: { title: string }) => h.title === "Chargebacks");
    expect(hit.section).toBe("chargebacks");
    expect(hit.url).toMatch(/#chargebacks$/);
  });

  it("finds endpoints by path, method, summary and parameter name", async () => {
    for (const q of ["/v1/refunds", "Create a refund", "idempotencyKey"]) {
      const body = (await ask(hub.raw, q)).json();
      expect(body.groups[1].hits.some((h: { path?: string }) => h.path === "/v1/refunds"), q).toBe(true);
    }
    expect((await ask(hub.raw, "/v1/refunds")).json().groups[1].hits[0].path).toBe("/v1/refunds");
  });

  it("finds notebooks by name, URL and Markdown cells", async () => {
    for (const q of ["Chargeback flow", "v1/chargebacks", "Reverses"]) {
      const body = (await ask(hub.raw, q)).json();
      expect(body.groups[2].hits.some((h: { file?: string }) => h.file === "chargeback.json"), q).toBe(true);
    }
  });
});

describe("US-H2.5/AC4 scopes, prefixes and the workspace picker", () => {
  it("narrows by scope and by in: prefixes; counts follow", async () => {
    const scoped = (await ask(hub.raw, "refund", "&scope=guides")).json();
    expect(scoped.groups).toHaveLength(1);
    expect(scoped.groups[0].kind).toBe("guide");
    const prefixed = (await ask(hub.raw, "in:api refund")).json();
    expect(prefixed.scope).toBe("api");
    expect(prefixed.groups.map((g: { kind: string }) => g.kind)).toEqual(["endpoint"]);
  });

  it("narrows to one workspace", async () => {
    expect((await ask(hub.raw, "zanzibarium", "&ws=w")).json().total).toBe(0);
    expect((await ask(hub.raw, "zanzibarium", "&ws=w2")).json().total).toBe(1);
  });
});

describe("US-H2.5/AC6 spelling hints", () => {
  it("offers a close spelling and no hint when nothing is close", async () => {
    const body = (await ask(hub.raw, "chargebak")).json();
    expect(body.total).toBe(0);
    expect(body.suggestion).toBe("chargeback");
    expect((await ask(hub.raw, "qqqqqqqq")).json().suggestion).toBeUndefined();
  });
});

describe("US-H2.5/AC7 only the caller's workspaces", () => {
  it("a word from another workspace gives no hit, count or hint", async () => {
    const secret = await ask(as(viewer), "zanzibarium");
    expect(secret.statusCode, secret.body).toBe(200);
    const body = secret.json();
    expect(body.total).toBe(0);
    expect(body.groups.every((g: { count: number }) => g.count === 0)).toBe(true);
    expect(body.suggestion).toBeUndefined();
    const close = (await ask(as(viewer), "zanzibariu")).json();
    expect(close.total).toBe(0);
    expect(close.suggestion).toBeUndefined();
  });
});

describe("US-H2.5/AC8 freshness and rebuild", () => {
  it("a saved guide is searchable at once", async () => {
    const started = Date.now();
    expect((await guide("w", "ops/runbook", GUIDE("Runbook", "The ephemeral token rotates.\n"))).statusCode).toBe(201);
    const body = (await ask(hub.raw, "ephemeral")).json();
    expect(body.total).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("an org admin rebuilds the index; a member cannot", async () => {
    const admin = await hub.app.inject({ method: "POST", url: "/api/search/reindex" });
    expect(admin.statusCode, admin.body).toBe(200);
    expect(admin.json().indexed).toBeGreaterThan(0);
    const member = await as(viewer)({ method: "POST", url: "/api/search/reindex" });
    expect(member.statusCode).toBe(403);
  });
});

describe("US-H2.5 accents", () => {
  it("finds Vietnamese text typed with or without accents, and highlights it as written", async () => {
    expect((await guide("w", "vi/dang-nhap", GUIDE("Đăng nhập", "Nhập mật khẩu của bạn.\n\n## Đổi mật khẩu\n\nMở phần cài đặt.\n"))).statusCode).toBe(201);
    for (const q of ["đăng nhập", "dang nhap", "ĐĂNG"]) {
      const hit = (await ask(hub.raw, q)).json().groups[0].hits.find((h: { title: string }) => h.title === "Đăng nhập");
      expect(hit?.titleHtml, q).toContain("<mark>Đăng</mark>");
    }
    for (const q of ["mật khẩu", "mat khau"]) {
      const hits: { title: string; url: string; snippetHtml: string }[] = (await ask(hub.raw, q)).json().groups[0].hits;
      expect(hits.find((h) => h.title === "Đăng nhập")?.snippetHtml, q).toBe("Nhập <mark>mật</mark> <mark>khẩu</mark> của bạn.");
      expect(hits.find((h) => h.title === "Đổi mật khẩu")?.url, q).toMatch(/#doi-mat-khau$/);
    }
  });
});

describe("US-H2.5 start-up indexing", () => {
  it("indexes guide files that were on disk before the hub started", async () => {
    const dir = await mkdtemp(join(tmpdir(), "beepost-hub-search-"));
    const file = join(dir, "w", "guides", "start", "atlas.md");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, GUIDE("Atlas", "## Compass\n\nA lodestone points north.\n"));
    const fresh = await startHub(dir);
    try {
      const body = (await fresh.app.inject({ method: "GET", url: "/api/search?q=lodestone" })).json();
      expect(body.total).toBeGreaterThan(0);
    } finally {
      await fresh.close();
    }
  });
});

describe("US-H2.5 benchmark", () => {
  it("20 000 sections answer with p95 under 150 ms", async () => {
    const dir = await mkdtemp(join(tmpdir(), "beepost-hub-bench-"));
    const file = join(dir, "w", "guides", "big", "atlas.md");
    await mkdir(dirname(file), { recursive: true });
    const parts = ["---\ntitle: Big guide\n---\n"];
    for (let i = 0; i < 20_000; i++) parts.push(`\n## Section ${i}\n\nRefund chargeback tenant${i} text.\n`);
    await writeFile(file, parts.join(""));
    const big = await startHub(dir);
    try {
      const times: number[] = [];
      for (let i = 0; i < 30; i++) {
        const at = performance.now();
        const res = await big.app.inject({ method: "GET", url: "/api/search?q=refund" });
        expect(res.statusCode, res.body).toBe(200);
        times.push(performance.now() - at);
      }
      times.sort((a, b) => a - b);
      const p95 = times[Math.floor(times.length * 0.95)]!;
      expect(p95).toBeLessThan(150);
    } finally {
      await big.close();
    }
  }, 120_000);
});
