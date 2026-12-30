// US-H11.4 — the spec pages through the app's routes, against a mocked hub (fetch; API-SPEC-GET): SCR-SPEC-DETAIL and its
// Design tab (AC1), SCR-SPEC-STORY (AC2), where a file's links lead and SCR-SPEC-DOC (AC3), the Assumed label (AC4), hostile
// files (AC5), diagrams and images (AC6). A page's address is /w/<ws>/specs/<repository>/<the file's path>?branch=<branch>.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

// jsdom has no layout to draw with. A picture in a diagram's source ends up in its SVG, as with the real mermaid.
const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (_id: string, source: string) => {
    const picture = /img: "([^"]+)"/.exec(source)?.[1];
    return { svg: `<svg data-testid="drawn">${picture ? `<image href="${picture}"></image>` : ""}</svg>` };
  }),
}));
vi.mock("mermaid", () => ({ default: mermaid }));

const AT = "2026-12-28T10:00:00.000Z";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const GITHUB = "https://github.com/acme/specs.git";
const BRANCH = "spec/p1";
const PAGES = "/w/w/specs/r1/specs";
const ON_BRANCH = "?branch=spec%2Fp1";
const BLOB = "https://github.com/acme/specs/blob/spec/p1";
const SPEC = "specs/P1-pay/spec.md";
const DESIGN = "specs/P1-pay/design.md";
const STORY = "specs/P1-pay/US-P1.2-two.md";
const NOTES = "specs/P1-pay/notes.md";

const SPEC_BODY = `# P1 — Pay

People pay online.

**Done when:** a card works.

## Functional requirements

### FR-P1.1 Cards

- [US-P1.1](US-P1.1-one.md) (M) — pay with one card

## Non-functional requirements

- **Speed:** a payment takes 2 s.

## Out of scope

- Cash.

## Decisions

- 2026-12-16 · Which bank? → Assumed: the first one.
- 2026-12-17 · Which card? → Visa.
`;

const row = (id: string, title: string, path: string, status: string, done: number, total: number) => ({ id, title, path, status, done, total });
const ONE = row("US-P1.1", "One card", "specs/P1-pay/US-P1.1-one.md", "done", 2, 3);
const TWO = row("US-P1.2", "Two cards", STORY, "review", 1, 2);
const PAY = { path: "specs/P1-pay", id: "P1", title: "Pay", status: "draft", archived: false, done: 1, total: 2, onlyHere: false };

/** API-SPEC-GET's answer for a Markdown file that is neither a spec nor a story. */
const docOf = (path: string, body: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: "doc", url: GITHUB, ref: BRANCH, defaultBranch: "main", commit: COMMIT, path, body,
  spec: null, design: "", stories: [], story: null, after: [], report: null, ...patch,
});
const specDoc = (body = SPEC_BODY, patch: Record<string, unknown> = {}) =>
  docOf(SPEC, body, { kind: "spec", spec: PAY, design: DESIGN, stories: [ONE, TWO], ...patch });
const storyDoc = (patch: Record<string, unknown> = {}) =>
  docOf(STORY, "# US-P1.2 — Two cards\n\n## Acceptance criteria\n\n- [x] **AC1** It pays.\n- [ ] **AC2** It prints.\n", {
    kind: "story",
    spec: PAY,
    story: {
      id: "US-P1.2", title: "Two cards", kind: "", status: "review", priority: "M", note: "", acDone: 1,
      ac: [{ id: "AC1", text: "It pays.", done: true }, { id: "AC2", text: "It prints.", done: false }],
    },
    after: [ONE, row("US-P9.9", "", "", "", 0, 0)],
    report: { path: "specs/P1-pay/reports/US-P1.2.md", body: "# Report two\n\nPaid twice. See [the story](../US-P1.2-two.md).\n" },
    ...patch,
  });

/** API-SPEC-GET's answers by `<branch> <path>`; the others are missing on the branch. */
let docs: Record<string, Record<string, unknown>>;
let asked: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  const ref = searchParams.get("ref") || "main";
  const file = /^\/api\/workspaces\/w\/spec-repos\/r1\/(specs\/.+)$/.exec(pathname)?.[1];
  if (file) {
    const key = `${ref} ${decodeURIComponent(file)}`;
    asked.push(key);
    const doc = docs[key];
    return doc ? reply(200, doc) : reply(404, { error: `no file ${decodeURIComponent(file)} on ${ref}` });
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/workspaces/w/spec-repos": {
      repos: [{
        id: "r1", url: GITHUB, credential: "none", publicKey: null, defaultBranch: "main", head: COMMIT,
        lastFetchAt: AT, lastError: null, addedAt: AT, addedBy: "u1",
      }],
      deployKey: null,
    },
    "/api/workspaces/w/spec-repos/r1/specs": {
      ref, defaultBranch: "main", branches: ["main", BRANCH], commit: COMMIT, folder: true, specs: [PAY], problems: [],
    },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}
const where = () => screen.getByTestId("where").textContent;

/** Opens a file's page on the branch spec/p1. */
const open = (path: string, search = ON_BRANCH) =>
  render(<MemoryRouter initialEntries={[`/w/w/specs/r1/${path}${search}`]}><App /><Where /></MemoryRouter>);
const onScreen = (id: string) => waitFor(() => expect(document.querySelector(`[data-screen-id="${id}"]`)).not.toBeNull());
const hrefOf = async (name: string) => (await screen.findByRole("link", { name })).getAttribute("href");
/** The one list item that holds `text`. */
function item(text: string): HTMLElement {
  const found = screen.getAllByRole("listitem").filter((li) => li.textContent?.includes(text));
  expect(found, text).toHaveLength(1);
  return found[0]!;
}

beforeEach(() => {
  docs = {
    [`${BRANCH} specs/P1-pay`]: specDoc(),
    [`${BRANCH} ${SPEC}`]: specDoc(),
    [`${BRANCH} ${DESIGN}`]: specDoc("# The design\n\nTwo tables.\n", { path: DESIGN }),
    [`${BRANCH} ${STORY}`]: storyDoc(),
    [`${BRANCH} ${NOTES}`]: docOf(NOTES, "# Notes\n\nAsk the bank.\n"),
  };
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H11.4/AC1 SCR-SPEC-DETAIL", () => {
  it("shows the goal, Done when, requirements, non-functional requirements, Out of scope, Decisions and the stories", async () => {
    open(SPEC);
    await onScreen("SCR-SPEC-DETAIL");
    // The title once: the page shows it, so the one of the file is left out.
    const titles = await screen.findAllByRole("heading", { level: 1 });
    expect(titles).toHaveLength(1);
    expect(titles[0]).toHaveTextContent("P1");
    expect(titles[0]).toHaveTextContent("Pay");
    expect(screen.getByText("draft")).toBeInTheDocument();
    expect(screen.getByText("People pay online.")).toBeInTheDocument();
    expect(screen.getByText("Done when:").parentElement).toHaveTextContent("a card works.");
    for (const name of ["Functional requirements", "FR-P1.1 Cards", "Non-functional requirements", "Out of scope", "Decisions"]) {
      expect(screen.getByRole("heading", { name }), name).toBeInTheDocument();
    }
    expect(within(item("pay with one card")).getByRole("link", { name: "US-P1.1" })).toBeInTheDocument();
    expect(item("a payment takes 2 s.")).toBeInTheDocument();
    expect(item("Cash.")).toBeInTheDocument();
    expect(item("Which card?")).toHaveTextContent("Visa.");

    const story = screen.getByRole("row", { name: /^US-P1\.1\b/ });
    expect(within(story).getAllByRole("cell").map((c) => c.textContent)).toEqual(["US-P1.1", "One card", "done", "2/3"]);
    expect(within(story).getByRole("link")).toHaveAttribute("href", `${PAGES}/P1-pay/US-P1.1-one.md${ON_BRANCH}`);
  });

  it("has a Design tab that opens design.md, and none without that file", async () => {
    const user = userEvent.setup();
    const first = open(SPEC);
    await user.click(await screen.findByRole("link", { name: "Design" }));
    expect(await screen.findByText("Two tables.")).toBeInTheDocument();
    expect(where()).toBe(`${PAGES}/P1-pay/design.md${ON_BRANCH}`);
    await onScreen("SCR-SPEC-DETAIL");
    expect(screen.getByRole("link", { name: "Design" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("People pay online.")).toBeNull();
    first.unmount();

    docs[`${BRANCH} ${SPEC}`] = specDoc(SPEC_BODY, { design: "" });
    open(SPEC);
    await screen.findByText("People pay online.");
    expect(screen.queryByRole("link", { name: "Design" })).toBeNull();
  });

  it("opens from its title in SCR-SPEC-LIST, on the branch chosen there", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/w/w/specs/r1${ON_BRANCH}`]}><App /><Where /></MemoryRouter>);
    await user.click(await screen.findByRole("link", { name: "Pay" }));
    expect(await screen.findByText("People pay online.")).toBeInTheDocument();
    await onScreen("SCR-SPEC-DETAIL");
    expect(where()).toContain(ON_BRANCH);
  });
});

describe("US-H11.4/AC2 SCR-SPEC-STORY", () => {
  it("shows the status, the priority, each criterion ticked or not, the stories it waits for and the report", async () => {
    open(STORY);
    await onScreen("SCR-SPEC-STORY");
    const title = await screen.findByRole("heading", { level: 1, name: /Two cards/ });
    expect(title).toHaveTextContent("US-P1.2");
    expect(screen.getByText("review")).toBeInTheDocument();
    expect(screen.getByText("Priority M")).toBeInTheDocument();

    const paid = within(item("It pays.")).getByRole("checkbox");
    const prints = within(item("It prints.")).getByRole("checkbox");
    expect(paid).toBeChecked();
    expect(prints).not.toBeChecked();
    // The hub writes nothing: a box is only shown.
    expect(paid).toBeDisabled();
    expect(prints).toBeDisabled();
    expect(item("It pays.")).not.toHaveTextContent("[x]");

    const waits = within(screen.getByRole("region", { name: "Waits for" })).getAllByRole("listitem");
    expect(waits).toHaveLength(2);
    expect(waits[0]).toHaveTextContent("US-P1.1");
    expect(waits[0]).toHaveTextContent("done");
    expect(within(waits[0]!).getByRole("link")).toHaveAttribute("href", `${PAGES}/P1-pay/US-P1.1-one.md${ON_BRANCH}`);
    // A story that isn't there is named, and leads nowhere.
    expect(waits[1]).toHaveTextContent("US-P9.9");
    expect(within(waits[1]!).queryByRole("link")).toBeNull();

    const report = screen.getByRole("region", { name: "Report" });
    expect(report).toHaveTextContent("Paid twice.");
    // Its links start from the report's own folder.
    expect(within(report).getByRole("link", { name: "the story" })).toHaveAttribute("href", `${PAGES}/P1-pay/US-P1.2-two.md${ON_BRANCH}`);
  });

  it("has no Report and no Waits for without them", async () => {
    docs[`${BRANCH} ${STORY}`] = storyDoc({ after: [], report: null });
    open(STORY);
    await screen.findByText("Priority M");
    expect(screen.queryByRole("region", { name: "Report" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Waits for" })).toBeNull();
  });

  it("shows the words of a slice's criteria, which its file only names", async () => {
    docs[`${BRANCH} ${STORY}`] = storyDoc({
      body: "- [x] UC-001/AC1\n",
      story: {
        id: "P1.2", title: "Two cards", kind: "slice", status: "doing", priority: "", note: "", acDone: 1,
        ac: [{ id: "AC1", text: "The order shows as paid.", done: true, uc: "UC-001" }],
      },
    });
    open(STORY);
    await screen.findByText("doing");
    const criterion = item("The order shows as paid.");
    expect(criterion).toHaveTextContent("UC-001/AC1");
    expect(within(criterion).getByRole("checkbox")).toBeChecked();
  });
});

describe("US-H11.4/AC3 where links lead", () => {
  const LINKS = [
    "[story](US-P1.1-one.md)", "[other](../P2-ship/spec.md#decisions)", "[spaced](a%20b.md)", "[ref][r]", "[here](#decisions)",
    "[readme](../../README.md)", "[code](../../internal/a.go#L3)", "[shot](shot.png)", "[web](https://example.test/x)",
    "[r]: ./notes.md", "## Decisions",
  ].join("\n\n");

  it("a .md file under specs/ opens in the hub on the same branch, any other file on the forge", async () => {
    docs[`${BRANCH} ${SPEC}`] = specDoc(LINKS);
    open(SPEC);
    expect(await hrefOf("story")).toBe(`${PAGES}/P1-pay/US-P1.1-one.md${ON_BRANCH}`);
    expect(await hrefOf("other")).toBe(`${PAGES}/P2-ship/spec.md${ON_BRANCH}#decisions`);
    expect(await hrefOf("spaced")).toBe(`${PAGES}/P1-pay/a%20b.md${ON_BRANCH}`);
    expect(await hrefOf("ref")).toBe(`${PAGES}/P1-pay/notes.md${ON_BRANCH}`);
    expect(await hrefOf("readme")).toBe(`${BLOB}/README.md`);
    expect(await hrefOf("code")).toBe(`${BLOB}/internal/a.go#L3`);
    expect(await hrefOf("shot")).toBe(`${BLOB}/specs/P1-pay/shot.png`);
    expect(await hrefOf("web")).toBe("https://example.test/x");
    // An anchor stays on the page, at the heading it names.
    const anchor = (await hrefOf("here"))!.split("#")[1];
    expect(screen.getByRole("heading", { name: "Decisions" }).id).toBe(anchor);
  });

  it("on the default branch the address names no branch, and the forge's does", async () => {
    docs[`main ${SPEC}`] = specDoc(LINKS, { ref: "main" });
    open(SPEC, "");
    expect(await hrefOf("story")).toBe(`${PAGES}/P1-pay/US-P1.1-one.md`);
    expect(await hrefOf("readme")).toBe("https://github.com/acme/specs/blob/main/README.md");
  });

  it("a GitLab repository attached by its ssh URL links to GitLab's pages", async () => {
    docs[`f#1 ${SPEC}`] = specDoc(LINKS, { ref: "f#1", url: "git@gitlab.com:acme/product.git" });
    open(SPEC, "?branch=f%231");
    expect(await hrefOf("code")).toBe("https://gitlab.com/acme/product/-/blob/f%231/internal/a.go#L3");
    expect(await hrefOf("story")).toBe(`${PAGES}/P1-pay/US-P1.1-one.md?branch=f%231`);
  });

  it("another Markdown file opens on SCR-SPEC-DOC, on the same branch", async () => {
    const user = userEvent.setup();
    docs[`${BRANCH} ${SPEC}`] = specDoc(LINKS);
    open(SPEC);
    await user.click(await screen.findByRole("link", { name: "ref" }));
    expect(await screen.findByText("Ask the bank.")).toBeInTheDocument();
    await onScreen("SCR-SPEC-DOC");
    expect(where()).toBe(`${PAGES}/P1-pay/notes.md${ON_BRANCH}`);
    expect(asked).toContain(`${BRANCH} ${NOTES}`);
  });

  it("a file that is missing on the branch is reported", async () => {
    open("specs/P1-pay/gone.md");
    expect(await screen.findByRole("alert")).toHaveTextContent("specs/P1-pay/gone.md");
  });
});

describe("US-H11.4/AC4 the Assumed label", () => {
  it("marks an answer of Decisions that starts with Assumed:, and nothing else", async () => {
    docs[`${BRANCH} ${SPEC}`] = specDoc([
      "## Notes", "- Which colour? → Assumed: blue.",
      "## Decisions",
      "- 2026-12-16 · Which bank? → Assumed: the first one.\n- 2026-12-17 · Which card? → Visa. Assumed: no other.\n- 2026-12-18 · Cash? → No.",
      "## Later", "- Which shop? → Assumed: ours.",
    ].join("\n\n"));
    open(SPEC);
    await screen.findByRole("heading", { name: "Decisions" });
    expect(within(item("Which bank?")).getByText("Assumed")).toBeInTheDocument();
    expect(item("Which bank?")).toHaveTextContent("the first one.");
    // An element of its own holds the label: in the other items the word is only text.
    expect(screen.getAllByText("Assumed")).toHaveLength(1);
    expect(item("Which card?")).toHaveTextContent("Visa. Assumed: no other.");
  });
});

describe("US-H11.4/AC5 hostile files", () => {
  const HOSTILE = [
    "Safe text.",
    "<script>window.hacked = 1</script>",
    "<img src=x onerror=\"window.hacked = 1\">",
    "a <b onclick=\"window.hacked = 1\">b</b> <iframe src=\"javascript:window.hacked = 1\"></iframe>",
    "[one](javascript:window.hacked=1) [two](JaVaScRiPt:window.hacked=1) [three][x] <javascript:window.hacked=1>",
    "[four](data:text/html,<script>1</script>) ![five](javascript:window.hacked=1)",
    "[x]: javascript:window.hacked=1",
    "- [ ] <script>window.hacked = 1</script>",
    "## Decisions",
    "- Which? → Assumed: <img src=x onerror=\"window.hacked = 1\"> [six](vbscript:x)",
  ].join("\n\n");

  it("HTML, scripts, event handlers and javascript: links never reach the page, in a file or in a report", async () => {
    docs[`${BRANCH} ${SPEC}`] = specDoc(HOSTILE);
    docs[`${BRANCH} ${STORY}`] = storyDoc({ body: HOSTILE, report: { path: "specs/P1-pay/reports/US-P1.2.md", body: HOSTILE } });
    docs[`${BRANCH} ${NOTES}`] = docOf(NOTES, HOSTILE);
    for (const [path, texts] of [[SPEC, 1], [STORY, 2], [NOTES, 1]] as const) {
      const { container, unmount } = open(path);
      expect(await screen.findAllByText("Safe text."), path).toHaveLength(texts);
      expect(container.querySelector("script, iframe, img, object, embed"), path).toBeNull();
      const attributes = [...container.querySelectorAll("*")].flatMap((el) => [...el.attributes]);
      expect(attributes.filter((a) => a.name.startsWith("on")), path).toEqual([]);
      expect(attributes.filter((a) => /^\s*(?:javascript|vbscript|data):/i.test(a.value)), path).toEqual([]);
      unmount();
    }
    expect((window as unknown as { hacked?: number }).hacked).toBeUndefined();
  });
});

describe("US-H11.4/AC6 diagrams and images", () => {
  it("draws a Mermaid diagram as in guides, and keeps D2 as code", async () => {
    docs[`${BRANCH} ${DESIGN}`] = specDoc("```mermaid\ngraph TD; A-->B\n```\n\n```d2\nshop -> bank\n```\n", { path: DESIGN });
    open(DESIGN);
    expect(await screen.findByTestId("drawn")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Diagram" })).toContainElement(screen.getByTestId("drawn"));
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), "graph TD; A-->B");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: "strict" }));
    expect(screen.getByText(/shop -> bank/).closest("pre")).not.toBeNull();
  });

  it("shows an image as a link and loads nothing from another host", async () => {
    docs[`${BRANCH} ${SPEC}`] = specDoc([
      "![Shot](shot.png)", "![](https://cdn.test/a.png)", "![Named][n]", "[![Build](https://ci.test/b.svg)](https://ci.test/run)",
      "[n]: https://cdn.test/named.png",
    ].join("\n\n"));
    const { container } = open(SPEC);
    expect(await hrefOf("Shot")).toBe(`${BLOB}/specs/P1-pay/shot.png`);
    expect(await hrefOf("Named")).toBe("https://cdn.test/named.png");
    // Without a description the link still has words to click.
    expect(container.querySelector('a[href="https://cdn.test/a.png"]')?.textContent).toBeTruthy();
    // An image inside a link leaves that link alone.
    expect(await hrefOf("Build")).toBe("https://ci.test/run");
    expect(container.querySelector("a a")).toBeNull();
    expect(document.querySelector('img, link[as="image"]')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => !url.startsWith("/api/"))).toEqual([]);
  });

  it("a diagram with a picture from another host doesn't load it", async () => {
    const picture = 'graph TD; A@{ img: "https://cdn.test/a.png" }';
    docs[`${BRANCH} ${DESIGN}`] = specDoc(`\`\`\`mermaid\ngraph TD; A-->B\n\`\`\`\n\n\`\`\`mermaid\n${picture}\n\`\`\`\n`, { path: DESIGN });
    const { container } = open(DESIGN);
    await screen.findAllByTestId("drawn");
    await waitFor(() => expect(screen.queryByText("Drawing…")).toBeNull());
    expect(container.querySelector("image, img")).toBeNull();
  });

  const SAFE = [
    'graph TD; A["one<br>two<br/>three"] <--> B', "classDiagram\nAnimal <|-- Duck\nclass Shape {\n<<interface>>\n}", "graph TD; A[\\Christmas\\] <-.-> B",
  ];
  // The mock can't tell what the real mermaid would load, so these must never reach it.
  it.each([
    ["video", "mermaid", `graph TD; A["<video src='https://cdn.test/a.mp4'></video>"]`],
    ["poster", "mermaid", `graph TD; A["<VIDEO poster='https://cdn.test/a.png'></VIDEO>"]`],
    ["audio", "mermaid", `graph TD; A["<audio src='https://cdn.test/a.mp3'></audio>"]`],
    ["background", "mermaid", `graph TD; A["<table background='https://cdn.test/a.png'><tr><td>x</td></tr></table>"]`],
    ["a tag after two brackets", "mermaid", `graph TD; A["<<video src='https://cdn.test/a.mp4'>>"]`],
    ["a <br> with attributes", "mermaid", `graph TD; A["<br style='background:red'>"]`],
    ["an escaped tag", "mermaid", String.raw`graph TD; A@{ label: "\u003cvideo src='https://cdn.test/a.mp4'>" }`],
    ["an escaped key", "mermaid", String.raw`graph TD; A@{ "\x69mg": "https://cdn.test/a.png" }`],
    ["an aliased key", "mermaid", `graph TD; A@{ label: &k img, *k : "https://cdn.test/a.png" }`],
    ["an escaped url()", "mermaid", String.raw`graph TD; A; style A background:u\rl(https://cdn.test/a.png)`],
    ["image-set()", "mermaid", `graph TD; A; style A background:image-set("https://cdn.test/a.png" 1x)`],
    ["a second word after the language", "mermaid&#32;x", `graph TD; A["<video src='https://cdn.test/b.mp4'></video>"]`],
  ])("a diagram that could load from another host is code, never drawn: %s", async (_name, lang, source) => {
    const fence = (name: string, text: string) => `\`\`\`${name}\n${text}\n\`\`\``;
    docs[`${BRANCH} ${DESIGN}`] = specDoc([...SAFE.map((s) => fence("mermaid", s)), fence(lang, source)].join("\n\n"), { path: DESIGN });
    open(DESIGN);
    // Line breaks, arrows and class annotations are no HTML: these are drawn.
    await waitFor(() => expect(screen.getAllByTestId("drawn")).toHaveLength(SAFE.length));
    expect(screen.queryByText("Drawing…")).toBeNull();
    const drawn = mermaid.render.mock.calls.map(([, text]) => text);
    expect(drawn).toEqual(expect.arrayContaining(SAFE));
    expect(drawn).not.toContain(source);
    expect([...document.querySelectorAll("pre")].map((pre) => pre.textContent)).toContain(source);
  });
});
