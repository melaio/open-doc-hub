#!/usr/bin/env node
// Seeds a running hub with demo data: workspaces, users and members, collections made from generated OpenAPI
// documents (request notebooks + API reference), and long guide pages in nested groups. Re-running it updates what it
// made and never deletes anything. Reads HUB_ADMIN_EMAIL, HUB_ADMIN_PASSWORD and HUB_PORT from the repo's .env when unset.
//   node apps/server/scripts/seed.mjs                      the hub on http://localhost:$HUB_PORT (8080)
//   HUB_URL=http://localhost:18080 node apps/server/scripts/seed.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.SEED_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "../../..");
try {
  for (const line of readFileSync(join(root, ".env"), "utf8").split("\n")) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
} catch {
  // no .env: the environment has to say it all
}
const BASE = (process.env.HUB_URL ?? `http://localhost:${process.env.HUB_PORT || 8080}`).replace(/\/$/, "");
const EMAIL = process.env.HUB_ADMIN_EMAIL;
const PASSWORD = process.env.HUB_ADMIN_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error("set HUB_ADMIN_EMAIL and HUB_ADMIN_PASSWORD (or put them in the repo's .env)");
  process.exit(1);
}
const USER_PASSWORD = process.env.SEED_USER_PASSWORD ?? "Seed-Passw0rd-2026!";

// ---------------------------------------------------------------------------------------------------------------- data

const WORKSPACES = {
  acme: {
    product: "Acme Commerce",
    collections: {
      catalog: ["products", "categories", "brands", "reviews", "inventory"],
      orders: ["carts", "orders", "shipments", "returns", "invoices"],
      customers: ["customers", "addresses", "wishlists", "loyalty-accounts"],
    },
  },
  payments: {
    product: "Acme Pay",
    collections: {
      core: ["payments", "refunds", "payouts", "disputes", "balances"],
      billing: ["subscriptions", "plans", "coupons", "usage-records"],
      webhooks: ["webhook-endpoints", "events"],
    },
  },
  platform: {
    product: "Acme Platform",
    collections: {
      identity: ["users", "teams", "roles", "api-keys", "sessions"],
      audit: ["audit-logs", "exports"],
      notifications: ["templates", "messages", "channels"],
    },
  },
};

const PEOPLE = [
  { email: "linh.nguyen@example.com", name: "Linh Nguyen", roles: { acme: "owner", payments: "editor", platform: "viewer" } },
  { email: "minh.tran@example.com", name: "Minh Tran", roles: { acme: "editor", payments: "owner" } },
  { email: "an.pham@example.com", name: "An Pham", roles: { acme: "editor", platform: "owner" } },
  { email: "sarah.cole@example.com", name: "Sarah Cole", roles: { acme: "viewer", payments: "viewer", platform: "editor" } },
  { email: "omar.haddad@example.com", name: "Omar Haddad", roles: { payments: "editor", platform: "editor" } },
  { email: "yuki.sato@example.com", name: "Yuki Sato", roles: { acme: "viewer", platform: "viewer" } },
  { email: "lucas.martin@example.com", name: "Lucas Martin", roles: { acme: "editor", payments: "viewer" } },
  { email: "hoa.le@example.com", name: "Hoa Le", roles: { payments: "editor", platform: "viewer" } },
];

// ------------------------------------------------------------------------------------------------------------ helpers

const F = "```";
const titleOf = (s) => s.split(/[-_]/).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const pascal = (s) => titleOf(s).replace(/ /g, "");
const singular = (s) => (s.endsWith("ies") ? `${s.slice(0, -3)}y` : s.endsWith("sses") ? s.slice(0, -2) : s.endsWith("s") ? s.slice(0, -1) : s);
const idPrefix = (s) => singular(s).replace(/-/g, "").slice(0, 3);

function rng(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];
const pickN = (rnd, arr, n) => [...arr].sort(() => rnd() - 0.5).slice(0, n);

const FIELD_POOL = {
  currency: { type: "string", example: "EUR", description: "ISO 4217 currency code, upper case." },
  amount: { type: "integer", example: 4990, description: "Amount in the currency's minor unit (cents for EUR)." },
  email: { type: "string", format: "email", example: "jane@example.com", description: "Contact address; lower-cased on save." },
  quantity: { type: "integer", minimum: 0, example: 3, description: "How many units; never negative." },
  tags: { type: "array", items: { type: "string" }, example: ["priority", "b2b"], description: "Free labels, up to 20, each up to 40 characters." },
  owner_id: { type: "string", example: "usr_8Fz2KqL0", description: "The user who owns the object." },
  expires_at: { type: "string", format: "date-time", example: "2027-01-31T23:59:59Z", description: "When the object stops being usable." },
  url: { type: "string", format: "uri", example: "https://example.com/callback", description: "An absolute HTTPS URL." },
  country: { type: "string", example: "VN", description: "ISO 3166-1 alpha-2 country code." },
  locale: { type: "string", example: "vi-VN", description: "BCP 47 language tag used for messages and documents." },
  priority: { type: "string", enum: ["low", "normal", "high"], example: "normal", description: "Processing priority." },
  notes: { type: "string", example: "Leave at the front desk.", description: "Internal notes, never shown to end customers." },
  external_ref: { type: "string", example: "ERP-2026-00412", description: "Your own identifier, unique per account." },
  version: { type: "integer", example: 7, description: "Incremented on every change; send it back in If-Match." },
};

const ERRORS = [
  ["400", "invalid_request", "A parameter is missing, has the wrong type or is out of range."],
  ["401", "unauthenticated", "The API key is missing, revoked or for another environment."],
  ["403", "forbidden", "The key is valid but its role may not do this."],
  ["404", "not_found", "No object with this id exists in this account."],
  ["409", "conflict", "The object changed since you read it, or the idempotency key was reused with another body."],
  ["422", "unprocessable", "The request is well formed but breaks a business rule."],
  ["429", "rate_limited", "Too many requests; wait for the Retry-After seconds."],
];

// ------------------------------------------------------------------------------------------------------------ OpenAPI

function opDescription(verb, label, many, product) {
  return [
    `${verb} ${label} in your ${product} account. The call is synchronous: when it answers 2xx the change is stored and visible to every other call, including list endpoints and webhooks that fire afterwards.`,
    "",
    `Use a **test key** (\`sk_test_…\`) while building: ${many} made with it live in the sandbox, are never billed and are wiped every Sunday at 00:00 UTC. Live keys (\`sk_live_…\`) only see live objects.`,
    "",
    "**Behaviour**",
    "",
    "- Every write accepts an `Idempotency-Key` header; a retry with the same key and body answers the first result for 24 hours.",
    "- Timestamps are RFC 3339 in UTC; amounts are integers in the currency's minor unit.",
    "- Unknown fields in the body are rejected with `400 invalid_request` so typos never pass silently.",
    "- `metadata` holds up to 50 keys of your own, each value up to 500 characters.",
    "",
    "**Errors**",
    "",
    "| Status | Code | When |",
    "|---|---|---|",
    ...ERRORS.map(([s, c, w]) => `| ${s} | \`${c}\` | ${w} |`),
    "",
    "> Rate limit: 100 requests per second per key in live mode, 25 in test mode. Bursts above it answer `429` with a `Retry-After` header.",
  ].join("\n");
}

function openapi(ws, def, col, resources) {
  const paths = {};
  const schemas = {
    Error: {
      type: "object",
      required: ["error"],
      properties: {
        error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: { type: "string", example: "invalid_request" },
            message: { type: "string", example: "limit must be between 1 and 100" },
            param: { type: "string", example: "limit" },
            request_id: { type: "string", example: "req_5Hc2Wn9Q" },
          },
        },
      },
    },
  };
  const errorResponses = Object.fromEntries(
    ERRORS.map(([s, c, w]) => [s, { description: w, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" }, example: { error: { code: c, message: w } } } } }]),
  );
  const tags = [];
  for (const res of resources) {
    const rnd = rng(`${ws}/${col}/${res}`);
    const one = singular(res);
    const S = pascal(one);
    const label = titleOf(one).toLowerCase();
    const extra = Object.fromEntries(pickN(rnd, Object.keys(FIELD_POOL), 5).map((k) => [k, FIELD_POOL[k]]));
    const props = {
      id: { type: "string", readOnly: true, example: `${idPrefix(res)}_${Math.floor(rnd() * 1e8).toString(36)}`, description: `Unique identifier of the ${label}.` },
      object: { type: "string", readOnly: true, example: one, description: "Always the object's type." },
      name: { type: "string", maxLength: 120, example: `Sample ${label}`, description: "Display name." },
      description: { type: "string", maxLength: 2000, example: `A ${label} created by the seed script.`, description: "Longer text shown in dashboards." },
      status: { type: "string", enum: ["draft", "active", "archived"], example: "active", description: "Lifecycle state; archived objects are read-only." },
      ...extra,
      metadata: { type: "object", additionalProperties: { type: "string" }, example: { source: "seed" }, description: "Your own key/value pairs." },
      created_at: { type: "string", format: "date-time", readOnly: true, example: "2026-11-02T09:14:00Z" },
      updated_at: { type: "string", format: "date-time", readOnly: true, example: "2026-12-10T16:40:12Z" },
    };
    schemas[S] = { type: "object", required: ["id", "object", "name", "status", "created_at"], properties: props };
    const input = Object.fromEntries(Object.entries(props).filter(([, v]) => !v.readOnly));
    schemas[`${S}Input`] = { type: "object", required: ["name"], properties: input };
    schemas[`${S}List`] = {
      type: "object",
      properties: {
        data: { type: "array", items: { $ref: `#/components/schemas/${S}` } },
        has_more: { type: "boolean", example: true },
        next_cursor: { type: "string", nullable: true, example: "cur_Q2xpZW50" },
      },
    };
    const sample = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.example ?? null]));
    const sampleIn = Object.fromEntries(Object.keys(input).map((k) => [k, sample[k]]));
    const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
    const json = (schema, example) => ({ "application/json": { schema, example } });
    const idParam = { name: "id", in: "path", required: true, schema: { type: "string" }, description: `The ${label}'s id.`, example: sample.id };
    const idem = { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 64 }, description: "Makes a retry safe: same key, same result for 24 hours." };
    const tag = titleOf(res);
    tags.push({ name: tag, description: `${titleOf(res)} of the ${def.product} ${titleOf(col)} API: create them, list them with filters and cursors, change them and archive them when they are no longer used.` });
    const op = (id, summary, verb, extraOp) => ({ operationId: id, summary, tags: [tag], description: opDescription(verb, `a ${label}`, res.replace(/-/g, " "), def.product), ...extraOp });
    paths[`/v1/${res}`] = {
      get: op(`list${pascal(res)}`, `List ${res.replace(/-/g, " ")}`, "Lists", {
        description: opDescription("Lists", `the ${res.replace(/-/g, " ")}`, res.replace(/-/g, " "), def.product),
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 }, description: "Page size." },
          { name: "cursor", in: "query", schema: { type: "string" }, description: "The `next_cursor` of the previous page." },
          { name: "status", in: "query", schema: { type: "string", enum: ["draft", "active", "archived"] }, description: "Only objects in this state." },
          { name: "q", in: "query", schema: { type: "string" }, description: "Full-text search over name and description." },
          { name: "created_after", in: "query", schema: { type: "string", format: "date-time" }, description: "Only objects created after this time." },
          { name: "sort", in: "query", schema: { type: "string", enum: ["created_at", "-created_at", "name", "-name"], default: "-created_at" } },
        ],
        responses: { 200: { description: "A page of results.", content: json(ref(`${S}List`), { data: [sample], has_more: true, next_cursor: "cur_Q2xpZW50" }) }, ...errorResponses },
      }),
      post: op(`create${S}`, `Create a ${label}`, "Creates", {
        parameters: [idem],
        requestBody: { required: true, content: json(ref(`${S}Input`), sampleIn) },
        responses: { 201: { description: `The new ${label}.`, content: json(ref(S), sample) }, ...errorResponses },
      }),
    };
    paths[`/v1/${res}/{id}`] = {
      get: op(`get${S}`, `Retrieve a ${label}`, "Retrieves", { parameters: [idParam], responses: { 200: { description: `The ${label}.`, content: json(ref(S), sample) }, ...errorResponses } }),
      patch: op(`update${S}`, `Update a ${label}`, "Updates", {
        parameters: [idParam, { name: "If-Match", in: "header", schema: { type: "string" }, description: "The `version` you read; 409 when it changed." }],
        requestBody: { required: true, content: json(ref(`${S}Input`), { name: `Renamed ${label}`, metadata: { source: "seed", step: "2" } }) },
        responses: { 200: { description: `The updated ${label}.`, content: json(ref(S), sample) }, ...errorResponses },
      }),
      delete: op(`delete${S}`, `Delete a ${label}`, "Deletes", { parameters: [idParam], responses: { 204: { description: "Deleted." }, ...errorResponses } }),
    };
    paths[`/v1/${res}/{id}/archive`] = {
      post: op(`archive${S}`, `Archive a ${label}`, "Archives", {
        // its own server (one, with a base path): it overrides the document's servers on this endpoint
        servers: [{ url: `https://jobs.eu-west-1.${ws}.example.com/async`, description: "Async jobs" }],
        parameters: [idParam, idem],
        requestBody: { required: false, content: json({ type: "object", properties: { reason: { type: "string", maxLength: 500 } } }, { reason: "No longer sold" }) },
        responses: { 200: { description: `The archived ${label}.`, content: json(ref(S), { ...sample, status: "archived" }) }, ...errorResponses },
      }),
    };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: `${def.product} ${titleOf(col)} API`,
      version: "2026-12-01",
      description: [
        `The ${titleOf(col)} API of ${def.product}: ${resources.map((r) => r.replace(/-/g, " ")).join(", ")}.`,
        "",
        "All requests go over HTTPS with a bearer API key. Bodies and answers are JSON encoded as UTF-8. Lists are cursor paginated, writes are idempotent with an `Idempotency-Key`, and every answer carries a `Request-Id` header to quote when you contact support.",
      ].join("\n"),
      contact: { name: "API support", email: "api@example.com" },
    },
    servers: [
      { url: `https://api.${ws}.example.com`, description: "Live" },
      { url: `https://sandbox.${ws}.example.com`, description: "Sandbox" },
      // a long regional host: the endpoint line cuts it and fades it on the left
      {
        url: `https://{region}.analytics.${ws}.example.com`,
        description: "Analytics (regional)",
        variables: { region: { default: "eu-west-1", enum: ["eu-west-1", "us-east-1", "ap-southeast-1"] } },
      },
    ],
    security: [{ bearer: [] }],
    tags,
    paths,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "API key" } }, schemas },
  };
}

// ------------------------------------------------------------------------------------------------------------- guides

function guidePage({ title, order, ws, def, res, col, topic }) {
  const rnd = rng(`${ws}/${title}`);
  const one = singular(res);
  const label = titleOf(one).toLowerCase();
  const many = res.replace(/-/g, " ");
  const host = `https://sandbox.${ws}.example.com`;
  const S = pascal(one);
  const fields = pickN(rnd, Object.keys(FIELD_POOL), 8);
  const people = pickN(rnd, PEOPLE, 3).map((p) => p.name);
  const L = [];
  const p = (...lines) => L.push(...lines, "");
  p("---", `title: ${title}`, `order: ${order}`, "---");
  p(
    `${topic} This page walks through it end to end with ${def.product}: what to set up first, the calls to make in order, what the answers look like, and what to do when something goes wrong. Every example runs against the sandbox (\`${host}\`), so you can copy it as it is with a test key.`,
  );
  p(
    `It is written for engineers integrating ${many} into a backend service. If you only need the reference for a single call, jump to [Create a ${label}](api:POST /v1/${res}) or [List ${many}](api:GET /v1/${res}) in the API reference.`,
  );
  p("## Overview");
  p(
    `A **${label}** is the unit the ${titleOf(col)} API works with. It is created in \`draft\`, becomes \`active\` once it is complete, and ends \`archived\` when it is no longer used. Archived ${many} stay readable forever, so reports and audit trails never lose a reference, but they can't be changed or used in new operations.`,
  );
  p(
    `Every ${label} has an \`id\` prefixed with \`${idPrefix(res)}_\`, a \`version\` that grows on each change, and a free \`metadata\` map. Use \`metadata\` to keep your own ids next to ours rather than a separate mapping table: it is returned on every read and can be filtered on in list calls.`,
  );
  p("```mermaid", "stateDiagram-v2", "  [*] --> draft", "  draft --> active: activate", "  active --> archived: archive", "  draft --> archived: archive", "  archived --> [*]", "```");
  p("## Before you start");
  p(
    "- An account on the sandbox and a **test** API key with the `editor` role (Settings → API keys).",
    `- \`curl\` 8+ or any HTTP client; the examples set \`Authorization: Bearer $${ws.toUpperCase()}_KEY\`.`,
    "- Your server's clock within a minute of UTC: signed webhooks older than five minutes are rejected.",
    `- An idea of how you will map ${many} to your own records (see *Keeping ids in sync* below).`,
    "- Optional: the Beepost notebooks of this collection, which hold every request on this page ready to run.",
  );
  p("## Step by step");
  const steps = [
    [`Create the ${label}`, `POST /v1/${res}`, `curl -X POST ${host}/v1/${res} \\\n  -H "Authorization: Bearer $KEY" \\\n  -H "Idempotency-Key: $(uuidgen)" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name": "First ${label}", "metadata": {"source": "guide"}}'`],
    [`Read it back`, `GET /v1/${res}/{id}`, `curl ${host}/v1/${res}/$ID \\\n  -H "Authorization: Bearer $KEY"`],
    [`Change a field`, `PATCH /v1/${res}/{id}`, `curl -X PATCH ${host}/v1/${res}/$ID \\\n  -H "Authorization: Bearer $KEY" \\\n  -H "If-Match: 1" \\\n  -H "Content-Type: application/json" \\\n  -d '{"description": "Updated from the guide"}'`],
    [`Find it in a list`, `GET /v1/${res}`, `curl "${host}/v1/${res}?q=First&limit=10&sort=-created_at" \\\n  -H "Authorization: Bearer $KEY"`],
    [`Archive it`, `POST /v1/${res}/{id}/archive`, `curl -X POST ${host}/v1/${res}/$ID/archive \\\n  -H "Authorization: Bearer $KEY" \\\n  -d '{"reason": "Guide finished"}'`],
  ];
  steps.forEach(([name, ep, code], i) => {
    p(`### ${i + 1}. ${name}`);
    p(`Call [${ep}](api:${ep}). ${i === 0 ? "Keep the `id` from the answer; the next steps use it as `$ID`." : i === 2 ? "Send the `version` you read in `If-Match`; if someone changed it meanwhile you get `409 conflict` and should read it again." : "The answer is the full object, the same shape as everywhere else."}`);
    p(`${F}bash`, code, F);
  });
  p("## What the answer looks like");
  const sample = { id: `${idPrefix(res)}_7k2m9x`, object: one, name: `First ${label}`, description: "Updated from the guide", status: "active", version: 2 };
  for (const f of fields.slice(0, 5)) sample[f] = FIELD_POOL[f].example ?? null;
  Object.assign(sample, { metadata: { source: "guide" }, created_at: "2026-12-14T08:00:00Z", updated_at: "2026-12-14T08:02:31Z" });
  p(`${F}json`, JSON.stringify(sample, null, 2), F);
  p("## Fields");
  p(
    "| Field | Type | Description |",
    "|---|---|---|",
    `| \`id\` | string | Unique id, prefixed \`${idPrefix(res)}_\`. Read-only. |`,
    "| `name` | string | Display name, up to 120 characters. Required on create. |",
    "| `description` | string | Longer text, up to 2000 characters. |",
    "| `status` | enum | `draft`, `active` or `archived`. |",
    ...fields.map((f) => `| \`${f}\` | ${FIELD_POOL[f].type}${FIELD_POOL[f].format ? ` (${FIELD_POOL[f].format})` : ""} | ${FIELD_POOL[f].description} |`),
    "| `metadata` | object | Up to 50 keys of your own. |",
    "| `created_at`, `updated_at` | date-time | RFC 3339, UTC. Read-only. |",
  );
  p("## Using it from TypeScript");
  p(
    `${F}ts`,
    `const BASE = "${host}";`,
    `const KEY = process.env.${ws.toUpperCase()}_KEY!;`,
    "",
    `export interface ${S} {`,
    "  id: string;",
    "  name: string;",
    '  status: "draft" | "active" | "archived";',
    "  version: number;",
    "  metadata: Record<string, string>;",
    "}",
    "",
    "async function call<T>(method: string, path: string, body?: unknown): Promise<T> {",
    "  const res = await fetch(BASE + path, {",
    "    method,",
    '    headers: { authorization: "Bearer " + KEY, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },',
    "    body: body === undefined ? undefined : JSON.stringify(body),",
    "  });",
    '  if (res.status === 429) throw new Error("rate limited, retry after " + res.headers.get("retry-after") + "s");',
    "  if (!res.ok) throw new Error((await res.json()).error.message);",
    "  return (await res.json()) as T;",
    "}",
    "",
    `export async function* all${pascal(res)}(): AsyncGenerator<${S}> {`,
    "  let cursor: string | undefined;",
    "  do {",
    `    const page = await call<{ data: ${S}[]; next_cursor?: string }>("GET", "/v1/${res}?limit=100" + (cursor ? "&cursor=" + cursor : ""));`,
    "    yield* page.data;",
    "    cursor = page.next_cursor ?? undefined;",
    "  } while (cursor);",
    "}",
    F,
  );
  p("## Keeping ids in sync");
  p(
    `Store our \`id\` on your record and your own id in \`metadata.external_id\`. When a webhook arrives for a ${label}, look it up by our id; when you only have yours, list with \`?q=\` or filter on metadata. Never parse the id: its format may grow longer, only the \`${idPrefix(res)}_\` prefix is stable.`,
  );
  p(
    `> **Tip** — run a nightly reconciliation that pages through every ${label} updated in the last 48 hours (\`created_after\` plus \`sort=-created_at\`) and compares versions. It catches the rare webhook you missed during a deploy.`,
  );
  p("## Errors and retries");
  p(
    "| Status | Retry? | What to do |",
    "|---|---|---|",
    "| 400 | No | Fix the request; `error.param` names the field. |",
    "| 401 / 403 | No | Check the key, its environment and its role. |",
    "| 404 | No | The id is wrong or belongs to the other environment. |",
    "| 409 | After a read | Read the object again and re-apply your change. |",
    "| 429 | Yes | Wait `Retry-After` seconds, then retry with the same Idempotency-Key. |",
    "| 5xx | Yes | Retry with exponential backoff (1s, 2s, 4s… up to 1 minute). |",
  );
  p(
    "Retries are only safe with an `Idempotency-Key`: the second call answers the first call's result instead of doing the work twice. Generate one key per logical operation, not per HTTP attempt.",
  );
  p("## Troubleshooting");
  const faq = [
    [`I get 404 for a ${label} I just created`, "You probably created it with a test key and read it with a live key (or the other way round). Objects never cross environments."],
    ["The list call misses recent objects", "Lists are strongly consistent, but the default sort is `-created_at`; with `sort=name` new objects can land on a later page. Follow `next_cursor` to the end."],
    ["PATCH answers 409 every time", "You send a stale `If-Match`. Read the object, take its current `version`, and send that one."],
    ["Archive answers 422", `Something still uses the ${label} (an open order, an active subscription…). The error's message names what; close that first.`],
    ["My webhook handler sees events twice", "Delivery is at least once. Deduplicate on the event `id` and make your handler idempotent."],
  ];
  for (const [q, a] of faq) p(`### ${q}`, a);
  p("## Related endpoints");
  p(
    `- [List ${many}](api:GET /v1/${res})`,
    `- [Create a ${label}](api:POST /v1/${res})`,
    `- [Retrieve a ${label}](api:GET /v1/${res}/{id})`,
    `- [Update a ${label}](api:PATCH /v1/${res}/{id})`,
    `- [Archive a ${label}](api:POST /v1/${res}/{id}/archive)`,
    `- [Delete a ${label}](api:DELETE /v1/${res}/{id})`,
  );
  p("## Changelog");
  p(
    `- **2026-12-01** — \`${fields[0]}\` and \`${fields[1]}\` can be filtered on in list calls. (${people[0]})`,
    `- **2026-10-15** — Archive takes an optional \`reason\`, shown in the audit log. (${people[1]})`,
    `- **2026-08-03** — \`If-Match\` on PATCH; without it the last write still wins. (${people[2]})`,
    "- **2026-05-20** — First version of this guide.",
  );
  return L.join("\n");
}

const group = (title, order) => `---\ntitle: ${title}\norder: ${order}\n---\n`;

function guides(ws, def) {
  const cols = Object.entries(def.collections);
  const all = cols.flatMap(([col, rs]) => rs.map((res) => ({ col, res })));
  const rnd = rng(ws);
  const out = [];
  const page = (path, title, order, topic, at = pick(rnd, all)) => out.push({ path, text: guidePage({ title, order, ws, def, topic, ...at }) });
  out.push({ path: "getting-started/_group", text: group("Getting started", 1) });
  page("getting-started/introduction", `Introduction to ${def.product}`, 1, `${def.product} gives you ${cols.length} APIs — ${cols.map(([c]) => titleOf(c)).join(", ")} — behind one key and one set of conventions.`, all[0]);
  page("getting-started/quickstart", "Quickstart: your first call in 5 minutes", 2, "This quickstart takes you from a new account to a working integration.", all[0]);
  page("getting-started/authentication", "Authentication and API keys", 3, "Every request is authenticated with a bearer API key tied to one environment and one role.");
  page("getting-started/environments", "Sandbox and live environments", 4, "The sandbox mirrors live exactly, except that nothing in it is billed or sent to real people.");
  page("getting-started/sdks", "Official SDKs and tools", 5, "You can call the API with any HTTP client; the SDKs add typed models, retries and pagination helpers.");
  out.push({ path: "concepts/_group", text: group("Concepts", 2) });
  [
    ["pagination", "Pagination with cursors", "List endpoints return pages linked by opaque cursors, stable even while objects are being created."],
    ["errors", "Errors", "Errors share one JSON shape and a small set of codes you can branch on safely."],
    ["idempotency", "Idempotent requests", "An Idempotency-Key makes any write safe to retry after a timeout or a dropped connection."],
    ["rate-limits", "Rate limits", "Limits are per key and per second, with headers that tell you how much room is left."],
    ["webhooks", "Webhooks", "Webhooks push every change to your endpoint, signed, retried for three days and delivered at least once."],
    ["versioning", "API versions and upgrades", "The API is versioned by date; your account is pinned to one version until you upgrade it."],
    ["metadata", "Metadata", "Metadata lets you keep your own keys and values on any object and filter on them."],
  ].forEach(([slug, title, topic], i) => page(`concepts/${slug}`, title, i + 1, topic));
  cols.forEach(([col, rs], ci) => {
    out.push({ path: `${col}/_group`, text: group(`${titleOf(col)} guides`, 3 + ci) });
    rs.forEach((res, i) => page(`${col}/working-with-${res}`, `Working with ${res.replace(/-/g, " ")}`, i + 1, `${titleOf(res)} are at the heart of the ${titleOf(col)} API.`, { col, res }));
  });
  out.push({ path: "operations/_group", text: group("Operations", 10) });
  out.push({ path: "operations/security/_group", text: group("Security", 1) });
  page("operations/security/key-rotation", "Rotating API keys without downtime", 1, "Keys should be rotated at least every 90 days, and at once when someone leaves the team.");
  page("operations/security/audit-trail", "Reading the audit trail", 2, "Every write, by a person or a key, is recorded with who, what, when and from where.");
  out.push({ path: "operations/runbooks/_group", text: group("Runbooks", 2) });
  page("operations/runbooks/incident-response", "Incident response", 1, "When the integration misbehaves in production, this runbook keeps the response calm and in order.");
  page("operations/runbooks/backfill", "Backfilling after an outage", 2, "After an outage on your side, backfill what you missed from the API instead of guessing.");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- HTTP

let cookie = "";
let csrf = "";
async function call(method, path, { json, text, headers = {}, ok = [] } = {}) {
  const h = { ...headers };
  if (cookie) Object.assign(h, { cookie, "x-csrf-token": csrf });
  let body;
  if (json !== undefined) [h["content-type"], body] = ["application/json", JSON.stringify(json)];
  if (text !== undefined) [h["content-type"], body] = ["text/markdown", text];
  const res = await fetch(BASE + path, { method, headers: h, body });
  const raw = await res.text();
  if (!res.ok && !ok.includes(res.status)) throw new Error(`${method} ${path} → ${res.status} ${raw.slice(0, 300)}`);
  const data = raw && res.headers.get("content-type")?.includes("json") ? JSON.parse(raw) : raw;
  return { status: res.status, headers: res.headers, data };
}

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  if (!res.ok) throw new Error(`login as ${EMAIL} → ${res.status} ${await res.text()}`);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  csrf = (await res.json()).csrfToken;
}

async function saveGuide(ws, path, text) {
  const url = `/api/workspaces/${ws}/guides/${path}`;
  const made = await call("PUT", url, { text, headers: { "if-none-match": "*" }, ok: [409] });
  if (made.status !== 409) return;
  const now = await call("GET", url);
  await call("PUT", url, { text, headers: { "if-match": now.headers.get("etag") } });
}

// ---------------------------------------------------------------------------------------------------------------- main

await login();
console.log(`seeding ${BASE} as ${EMAIL}`);
const { data: known } = await call("GET", "/api/users");
const byEmail = new Map(known.users.map((u) => [u.email, u]));
for (const person of PEOPLE) {
  if (!byEmail.has(person.email)) await call("POST", "/api/users", { json: { email: person.email, name: person.name, password: USER_PASSWORD } });
}
let notebooks = 0;
let pages = 0;
for (const [ws, def] of Object.entries(WORKSPACES)) {
  await call("POST", "/api/workspaces", { json: { name: ws }, ok: [409] });
  for (const [col, resources] of Object.entries(def.collections)) {
    await call("POST", `/api/workspaces/${ws}/collections`, { json: { name: col }, ok: [409] });
    const doc = openapi(ws, def, col, resources);
    await call("POST", `/api/workspaces/${ws}/collections/${col}/openapi/apply`, { json: { text: JSON.stringify(doc, null, 2) } });
    const { data } = await call("GET", `/api/workspaces/${ws}/collections/${col}/notebooks`);
    notebooks += data.notebooks.length;
    console.log(`  ${ws}/${col}: ${data.notebooks.length} notebooks`);
  }
  const list = guides(ws, def);
  for (const g of list) await saveGuide(ws, g.path, g.text);
  pages += list.length;
  console.log(`  ${ws}: ${list.length} guide files`);
  for (const person of PEOPLE) {
    const role = person.roles[ws];
    if (role) await call("PUT", `/api/workspaces/${ws}/members/${encodeURIComponent(person.email)}`, { json: { role } });
  }
}
const { data: idx } = await call("POST", "/api/search/reindex");
console.log(`done: ${Object.keys(WORKSPACES).length} workspaces, ${notebooks} notebooks, ${pages} guide files, ${PEOPLE.length} users (password ${USER_PASSWORD}), search indexed ${JSON.stringify(idx.indexed)}`);
