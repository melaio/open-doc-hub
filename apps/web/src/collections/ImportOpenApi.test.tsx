// US-H2.2 — SCR-COLLECTION-IMPORT-OPENAPI against a mocked hub (fetch): a URL, an uploaded file or pasted text (AC1), the
// preview with the API's counts and each operation's state (AC2), removed operations deleted only when ticked (AC5), the
// parser's path and message shown (AC6), and no import form for a viewer (AC7).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { ImportOpenApi } from "./ImportOpenApi";

const YAML = "openapi: 3.1.0\ninfo:\n  title: Payments API\n  version: '2026-11'\npaths: {}\n";
const URL_IN = "https://api.example.com/openapi.yaml";
const PREVIEW = {
  api: { title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0", operations: 4, servers: 1 },
  operations: [
    { key: "listPayments", state: "new", method: "GET", path: "/payments", name: "List payments", folder: "Money/Payments", file: "Money/Payments/list-payments.json" },
    { key: "createPayment", state: "changed", method: "POST", path: "/payments", name: "Create a payment", folder: "Money/Payments", file: "Money/Payments/create-a-payment.json" },
    { key: "GET /health", state: "unchanged", method: "GET", path: "/health", name: "Health", folder: "Other", file: "Other/health.json" },
    { key: "testWebhook", state: "removed", method: "POST", path: "/webhooks/test", name: "Send a test webhook", folder: "Webhooks", file: "Webhooks/send-a-test-webhook.json", gone: true },
  ],
  counts: { new: 1, changed: 1, removed: 1, unchanged: 1 },
  synced: null,
};
const APPLIED = {
  created: 1, updated: 1, deleted: 1, kept: 0, unchanged: 1,
  synced: { document: "openapi.yaml", source: URL_IN, syncedAt: new Date().toISOString(), title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0" },
};

let role: "viewer" | "editor" | "owner";
let calls: { what: string; body: Record<string, unknown> }[];
let invalid: boolean;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  if (pathname === "/api/auth/me") {
    return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  }
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role }] });
  if (pathname === "/api/workspaces/w/collections") return reply(200, { collections: [{ workspace: "w", name: "c", createdAt: "" }] });
  if (pathname.startsWith("/api/workspaces/w/collections/c/openapi/")) {
    const what = pathname.split("/").pop()!;
    calls.push({ what, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    if (invalid) {
      return reply(422, { error: "/paths/~1pets/get: must have required property 'responses'", path: "/paths/~1pets/get", message: "must have required property 'responses'" });
    }
    return reply(200, what === "preview" ? PREVIEW : APPLIED);
  }
  return reply(404, { error: `no mock for ${init.method ?? "GET"} ${pathname}` });
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/w/w/c/c/openapi"]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/c/:col/openapi" element={<ImportOpenApi />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

/** Types the URL and asks for the preview; resolves when the operations table is shown. */
async function previewUrl(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Document URL"), URL_IN);
  await user.click(screen.getByRole("button", { name: "Preview" }));
  return screen.findByRole("table", { name: "Operations" });
}

beforeEach(() => {
  role = "editor";
  calls = [];
  invalid = false;
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI", () => {
  it("AC1: a URL is sent for the hub to fetch", async () => {
    const user = userEvent.setup();
    open();
    await previewUrl(user);
    expect(calls).toEqual([{ what: "preview", body: { url: URL_IN } }]);
  });

  it("AC1: an uploaded file is sent as its text", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("radio", { name: "Upload a file" }));
    await user.upload(screen.getByLabelText("OpenAPI file"), new File([YAML], "openapi.yaml", { type: "application/yaml" }));
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("table", { name: "Operations" });
    expect(calls).toEqual([{ what: "preview", body: { text: YAML } }]);
  });

  it("AC1: pasted text is sent as it is", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("radio", { name: "Paste text" }));
    await user.click(screen.getByLabelText("OpenAPI text"));
    await user.paste(YAML);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("table", { name: "Operations" });
    expect(calls).toEqual([{ what: "preview", body: { text: YAML } }]);
  });

  it("AC2: the preview shows the API's name, version and counts, and each operation's state; nothing is applied", async () => {
    const user = userEvent.setup();
    open();
    const table = await previewUrl(user);
    const section = screen.getByRole("region", { name: "Preview" });
    expect(within(section).getByRole("heading", { name: /Payments API/ })).toHaveTextContent("2026-11");
    expect(within(section).getByText("OpenAPI 3.1.0 · 4 operations · 1 server")).toBeInTheDocument();
    expect(within(section).getByText("1 new · 1 changed · 1 removed · 1 unchanged")).toBeInTheDocument();
    const rows = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(rows).toEqual([
      ["New", "GET", "/payments", "List payments", "Money/Payments", ""],
      ["Changed", "POST", "/payments", "Create a payment", "Money/Payments", ""],
      ["Unchanged", "GET", "/health", "Health", "Other", ""],
      ["Removed not in the API", "POST", "/webhooks/test", "Send a test webhook", "Webhooks", ""],
    ]);
    expect(calls.map((c) => c.what)).toEqual(["preview"]);
  });

  it("AC5: a removed operation is deleted only when ticked", async () => {
    const user = userEvent.setup();
    open();
    await previewUrl(user);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Imported: 1 new, 1 updated, 1 deleted");
    expect(calls[1]).toEqual({ what: "apply", body: { url: URL_IN, remove: [] } });

    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("table", { name: "Operations" });
    await user.click(screen.getByRole("checkbox", { name: "Delete Send a test webhook" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("status");
    expect(calls[3]).toEqual({ what: "apply", body: { url: URL_IN, remove: ["testWebhook"] } });
  });

  it("US-H2.3/AC1: a category typed before Apply is sent with it; left as it was, none is sent", async () => {
    const user = userEvent.setup();
    open();
    await previewUrl(user);
    await user.type(screen.getByLabelText("Category"), "Payments/Cards");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("status");
    expect(calls[1]).toEqual({ what: "apply", body: { url: URL_IN, remove: [], category: "Payments/Cards" } });
  });

  it("AC6: an invalid document shows the parser's path and message", async () => {
    invalid = true;
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByLabelText("Document URL"), URL_IN);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("/paths/~1pets/get: must have required property 'responses'");
    expect(screen.queryByRole("table", { name: "Operations" })).toBeNull();
  });

  it("AC7: a viewer gets no import form", async () => {
    role = "viewer";
    open();
    expect(await screen.findByRole("note")).toHaveTextContent("Only the workspace's editors and owners can import an OpenAPI document.");
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
    expect(screen.queryByLabelText("Document URL")).toBeNull();
  });
});
