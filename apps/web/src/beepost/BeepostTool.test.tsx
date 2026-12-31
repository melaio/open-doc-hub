// SCR-BEEPOST-TOOL's environment page against a mocked hub (fetch): saving a new value for a variable that is already
// secret, which leaves the notebook's version as it was, and the form that adds an environment.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { BeepostTool } from "./BeepostTool";

// Melaio's own pages and store don't matter here.
vi.mock("./melaio/screens/beequest/Flow", () => ({ FlowPage: () => null }));
vi.mock("./melaio/screens/beequest/Request", () => ({ RequestPage: () => null }));
vi.mock("./melaio/host/Alerts", () => ({ Alerts: () => null }));
vi.mock("./melaio/store/beequest", () => {
  const state = { envId: undefined, profileOf: {}, items: [], setCurrent: () => undefined, setEnv: () => undefined, setProfile: () => undefined, load: async () => undefined };
  return { connectHub: async () => undefined, useBee: Object.assign((pick: (s: typeof state) => unknown) => pick(state), { getState: () => state }) };
});

const NOTEBOOK = {
  format: "melaio.notebook", version: 1, kind: "env", name: "Staging",
  cells: [{ kind: "beepost", variant: "env", data: { vars: [], profiles: [{ id: "admin", name: "Admin", vars: [{ key: "apiKey", value: "", secret: true }] }] } }],
};

let puts: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const w = "/api/workspaces/w";
  if (pathname === "/api/auth/me") return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role: "editor" }] });
  if (pathname === "/api/hub/config") return reply(200, { aiLinks: false, envSetupRole: "editor" });
  if (pathname === `${w}/guides`) return reply(200, { tree: [] });
  if (pathname === `${w}/comments/counts`) return reply(200, { counts: {} });
  if (pathname === `${w}/comments`) return reply(200, { threads: [] });
  if (pathname === `${w}/collections/c/notebooks`) return reply(200, { notebooks: [{ id: "repo:env.json", file: "env.json", kind: "env", name: "Staging", version: "v1", updatedAt: "", updatedBy: null }] });
  if (pathname === `${w}/collections/c/export/env.json`) return reply(200, NOTEBOOK);
  if (pathname === `${w}/collections/c/secrets/env.json`) return reply(200, { secrets: [{ name: "apiKey", profile: "admin", set: puts.length > 0 }] });
  if (pathname === `${w}/collections/c/notebooks/env.json`) {
    // The value goes to the secret store: the file and its version stay the same.
    if (init.method === "PUT") puts.push(String(init.body));
    return reply(200, { file: "env.json", kind: "env", name: "Staging", version: "v1", notebook: NOTEBOOK });
  }
  return reply(404, { error: `no mock for ${pathname}` });
}

beforeEach(() => {
  puts = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows a secret's new value as saved, on the same profile, though the version doesn't change", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/w/w/c/c/beepost/env.json"]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/c/:col/beepost/*" element={<BeepostTool />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByLabelText("New environment name")).toBeInTheDocument();
  await user.click(await screen.findByRole("tab", { name: "Admin" }));
  await user.type(screen.getByLabelText("Value of apiKey"), "s3cret");
  expect(screen.getByText("unsaved")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByText("unsaved")).toBeNull());
  expect(puts).toHaveLength(1);
  expect(puts[0]).toContain("s3cret");
  expect(screen.getByRole("tab", { name: "Admin" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByLabelText("Value of apiKey")).toHaveValue("");
  await waitFor(() => expect(screen.getByLabelText("Value of apiKey")).toHaveAttribute("placeholder", expect.stringContaining("•••• set")));
});
