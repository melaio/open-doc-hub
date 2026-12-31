// H14.5 — each repository of a workspace is pulled on its own: by its button (API-SOURCE-PULL), its webhook
// (API-SOURCE-WEBHOOK) and the schedule; one whose host hangs delays no other; and pages the root's repository gets in a
// folder where another one is shown stay hidden, with a warning. The criteria are those of UC-003.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startHub, type Hub, type Send } from "./hub";
import { startGitRemote, type GitRemote } from "./testdata/git-remote";

const BILLING = "services/billing";
const SETUP = "# Setup\n\nInstall it.\n";
/** Git's time limit in these hubs. */
const TIME_LIMIT = 8_000;
/** Work that takes longer waited for the repository that hangs; well under TIME_LIMIT, well over what the work takes. */
const PATIENCE = 5_000;

type Node = { kind: string; path: string; page?: string; children?: Node[] };
type Listed = { id: string; mount: string; head: string | null; lastPullAt: string | null; lastError: string | null; warning: string | null };

let remote: GitRemote;
let hub: Hub;
const admin: Send = (o) => hub.app.inject(o);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A new hub whose schedule pulls every `pullInterval` seconds (0: never). */
async function open(pullInterval: number): Promise<void> {
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile: remote.caFile, timeoutMs: TIME_LIMIT, pullInterval } });
}

const teamOf = (ws: string): string => `${ws}-team`;
const billingOf = (ws: string): string => `${ws}-billing`;

const attach = (ws: string, mount: string, name: string, more: Record<string, unknown> = {}) =>
  admin({ method: "PUT", url: `/api/workspaces/${ws}/sources`, payload: { mount, url: remote.url(name), credential: "none", ...more } });
async function attached(ws: string, mount: string, name: string, more: Record<string, unknown> = {}): Promise<void> {
  const res = await attach(ws, mount, name, more);
  expect(res.statusCode, res.body).toBe(200);
}
async function emptyWorkspace(ws: string): Promise<void> {
  const res = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  expect(res.statusCode, res.body).toBe(201);
}
/** Workspace `ws` with a repository at the root and one at services/billing (its pages in docs/). */
async function workspace(ws: string): Promise<void> {
  await emptyWorkspace(ws);
  await remote.repo(teamOf(ws), { "index.md": "# Team docs\n", "services/overview.md": "# All services\n" });
  await attached(ws, "", teamOf(ws));
  await remote.repo(billingOf(ws), { "README.md": "# Billing's code\n", "docs/index.md": "# Billing\n", "docs/setup.md": SETUP });
  await attached(ws, BILLING, billingOf(ws), { folder: "docs" });
}

const guideUrl = (ws: string, path: string): string => `/api/workspaces/${ws}/guides/${path}`;
async function read(ws: string, path: string): Promise<{ text: string; etag: string }> {
  const res = await admin({ method: "GET", url: guideUrl(ws, path) });
  expect(res.statusCode, res.body).toBe(200);
  return { text: res.json().text, etag: String(res.headers.etag) };
}
const save = (ws: string, path: string, text: string, etag: string) =>
  admin({ method: "PUT", url: guideUrl(ws, path), headers: { "content-type": "text/markdown", "if-match": etag }, payload: text });
/** The paths of every page of the tree, a folder's own page included. */
const pathsOf = (nodes: Node[]): string[] =>
  nodes.flatMap((n) => (n.kind === "page" ? [n.path] : [...(n.page === undefined ? [] : [n.page]), ...pathsOf(n.children ?? [])]));
async function pages(ws: string): Promise<string[]> {
  const res = await admin({ method: "GET", url: `/api/workspaces/${ws}/guides` });
  expect(res.statusCode, res.body).toBe(200);
  return pathsOf(res.json().tree);
}
async function search(word: string): Promise<{ total: number; body: string }> {
  const res = await admin({ method: "GET", url: `/api/search?q=${word}` });
  expect(res.statusCode, res.body).toBe(200);
  return { total: res.json().total, body: res.body };
}

/** The source at `mount`, as API-SOURCE-LIST answers it. */
async function sourceAt(ws: string, mount: string): Promise<Listed> {
  const res = await admin({ method: "GET", url: `/api/workspaces/${ws}/sources` });
  expect(res.statusCode, res.body).toBe(200);
  const found = (res.json().sources as Listed[]).find((s) => s.mount === mount);
  expect(found, `a source at "${mount}"`).toBeDefined();
  return found!;
}
const sourceUrl = (ws: string, id: string, what: string): string => `/api/workspaces/${ws}/sources/${id}/${what}`;
/** API-SOURCE-PULL of the source at `mount`, by its id. */
const pullAt = async (ws: string, mount: string) => admin({ method: "POST", url: sourceUrl(ws, (await sourceAt(ws, mount)).id, "pull") });
/** API-SOURCE-PULL by the path that means the root. */
const pullRoot = (ws: string) => admin({ method: "POST", url: `/api/workspaces/${ws}/source/pull` });

/** API-SOURCE-WEBHOOK-GET of the source at `mount`, by its id. */
async function webhookAt(ws: string, mount: string): Promise<{ path: string; secret: string }> {
  const res = await admin({ method: "GET", url: sourceUrl(ws, (await sourceAt(ws, mount)).id, "webhook") });
  expect(res.statusCode, `the webhook of the source at "${mount}": ${res.body}`).toBe(200);
  return res.json();
}
/** A push to main, sent to the webhook address `path` as GitHub does, signed with `secret`; no session. */
function pushEvent(path: string, secret: string) {
  const payload = JSON.stringify({ ref: "refs/heads/main" });
  const signature = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
  return hub.raw({ method: "POST", url: path, headers: { "content-type": "application/json", "x-github-event": "push", "x-hub-signature-256": signature }, payload });
}

/** What `work` answers; fails with `late` when it takes more than `ms`. */
async function within<T>(ms: number, work: Promise<T>, late: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  const done = await Promise.race([work.then((out) => ({ out })), tooLate]);
  clearTimeout(timer);
  expect(done, late).toBeDefined();
  return done!.out;
}
/** Work that must not wait for the repository that hangs. */
const meanwhile = <T>(work: Promise<T>, what: string): Promise<T> => within(PATIENCE, work, `${what} waited for the repository that hangs`);
/** Waits until `n` calls hang at the git host. */
const hanging = (n: number) => vi.waitFor(() => expect(remote.held(), "calls that hang").toBe(n), { timeout: 5_000, interval: 50 });

beforeAll(async () => {
  remote = await startGitRemote();
  await open(0);
}, 60_000);

afterEach(() => remote.up());

afterAll(async () => {
  await hub?.close();
  await remote?.close();
});

describe("H14.5 API-SOURCE-WEBHOOK, API-SOURCE-PULL of one repository", () => {
  it("UC-003/AC3 a push event pulls only the repository it is signed for: its page changes in the hub and in search; the other's secret is refused", async () => {
    await workspace("hooks");
    const billing = await webhookAt("hooks", BILLING);
    const team = await webhookAt("hooks", "");
    expect(billing.path).toBe(sourceUrl("hooks", (await sourceAt("hooks", BILLING)).id, "webhook"));
    expect(billing.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(billing.secret).not.toBe(team.secret);
    const before = { team: await sourceAt("hooks", ""), billing: await sourceAt("hooks", BILLING) };
    const text = "# Refund windows\n\nRefunds take quokkaday days.\n";
    const pushed = await remote.commit(billingOf("hooks"), { "docs/setup.md": text });
    await remote.commit(teamOf("hooks"), { "index.md": "# Team docs v2\n" });

    expect((await pushEvent(billing.path, team.secret)).statusCode).toBe(401);
    expect((await pushEvent(team.path, billing.secret)).statusCode).toBe(401);
    await sleep(800);
    expect({ team: await sourceAt("hooks", ""), billing: await sourceAt("hooks", BILLING) }).toEqual(before);

    const res = await pushEvent(billing.path, billing.secret);
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json()).toEqual({ queued: true });
    await vi.waitFor(async () => expect((await sourceAt("hooks", BILLING)).head).toBe(pushed), { timeout: 10_000, interval: 100 });
    expect((await read("hooks", `${BILLING}/setup`)).text).toBe(text);
    const found = await search("quokkaday");
    expect(found.total, found.body).toBeGreaterThan(0);
    expect(found.body).toContain("Refund windows");
    // Room for a pull of the root's to run, were one queued.
    await sleep(800);
    expect(await sourceAt("hooks", "")).toEqual(before.team);
    expect((await read("hooks", "index")).text).toBe("# Team docs\n");
    const events = await admin({ method: "GET", url: sourceUrl("hooks", before.billing.id, "events") });
    expect(events.statusCode, events.body).toBe(200);
    expect(events.json().events).toMatchObject([{ kind: "webhook", result: "updated", commit: pushed }, { kind: "attach" }]);
  }, 30_000);

  it("UC-003/RULE-03 a source that isn't in the workspace answers a signed call as a bad signature", async () => {
    await workspace("mine");
    await workspace("theirs");
    const { secret } = await webhookAt("theirs", BILLING);
    const { id } = await sourceAt("theirs", BILLING);
    expect((await pushEvent(sourceUrl("mine", id, "webhook"), secret)).statusCode).toBe(401);
    expect((await pushEvent(sourceUrl("theirs", "nope", "webhook"), secret)).statusCode).toBe(401);
  }, 30_000);

  it("UC-003/1a the pull button of one repository shows its change and names its page as the hub shows it; the root's isn't pulled", async () => {
    await workspace("button");
    const team = await sourceAt("button", "");
    await remote.commit(teamOf("button"), { "index.md": "# Team docs v2\n" });
    const head = await remote.commit(billingOf("button"), { "docs/setup.md": "# Setup v2\n", "README.md": "# Billing's code v2\n" });
    const res = await pullAt("button", BILLING);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ result: "updated", head, changed: [`${BILLING}/setup`], source: { head, lastError: null } });
    expect((await read("button", `${BILLING}/setup`)).text).toBe("# Setup v2\n");
    expect(await sourceAt("button", "")).toEqual(team);
  });

  it("UC-003/1a a pull of an unknown source, or through another workspace, answers 404 and names the source", async () => {
    await workspace("own");
    await emptyWorkspace("other");
    const { id } = await sourceAt("own", BILLING);
    for (const url of [sourceUrl("other", id, "pull"), sourceUrl("own", "nope", "pull")]) {
      const res = await admin({ method: "POST", url });
      expect(res.statusCode, res.body).toBe(404);
      expect(res.json().error, url).toMatch(/no git repository (\S+) is attached/);
    }
  });
});

describe("H14.5 a repository whose host hangs", () => {
  it("UC-003/AC5 a page of another repository is saved and pulled without waiting for it; it ends at git's time limit", async () => {
    await workspace("stuck");
    const page = await read("stuck", `${BILLING}/setup`);
    remote.hang(teamOf("stuck"));
    const pulling = pullRoot("stuck");
    await hanging(1);

    const saved = await meanwhile(save("stuck", `${BILLING}/setup`, `${page.text}\nThen run it.\n`, page.etag), "the save");
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().git).toMatchObject({ mount: BILLING, pushed: true });
    const head = await remote.commit(billingOf("stuck"), { "docs/faq.md": "# FAQ\n" });
    const pulled = await meanwhile(pullAt("stuck", BILLING), "the pull");
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect(pulled.json()).toMatchObject({ result: "updated", head, changed: [`${BILLING}/faq`] });
    expect(remote.held(), "the root's pull still hangs").toBe(1);

    const ended = await within(TIME_LIMIT + PATIENCE, pulling, "the pull that hangs didn't end at git's time limit");
    expect(ended.statusCode, ended.body).toBe(504);
    expect((await sourceAt("stuck", "")).lastError).toMatch(/stopped after/);
    expect((await sourceAt("stuck", BILLING)).lastError).toBeNull();
  }, 40_000);

  it("UC-003/E1 while a save's push hangs, its page is readable and the root's repository is saved and pulled", async () => {
    await workspace("push");
    const page = await read("push", `${BILLING}/setup`);
    const top = await read("push", "index");
    const text = `${page.text}\nThen run it.\n`;
    remote.hang(billingOf("push"));
    const saving = save("push", `${BILLING}/setup`, text, page.etag);
    await hanging(1);

    expect((await meanwhile(read("push", `${BILLING}/setup`), "the read")).text).toBe(text);
    const saved = await meanwhile(save("push", "index", `${top.text}\nStill here.\n`, top.etag), "the save");
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().git).toMatchObject({ mount: "", pushed: true });
    const pulled = await meanwhile(pullRoot("push"), "the pull");
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect(remote.held(), "the push still hangs").toBe(1);

    remote.up();
    const kept = await saving;
    expect(kept.statusCode, kept.body).toBe(200);
  }, 40_000);

  it("UC-003/RULE-02 while an attach hangs, the repositories already attached are saved and pulled", async () => {
    await workspace("attach");
    const page = await read("attach", `${BILLING}/setup`);
    await remote.repo("attach-ledger", { "index.md": "# Ledger\n" });
    remote.hang("attach-ledger");
    const attaching = attach("attach", "services/ledger", "attach-ledger");
    await hanging(1);

    const saved = await meanwhile(save("attach", `${BILLING}/setup`, `${page.text}\nThen run it.\n`, page.etag), "the save");
    expect(saved.statusCode, saved.body).toBe(200);
    const pulled = await meanwhile(pullRoot("attach"), "the pull");
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect(remote.held(), "the attach still hangs").toBe(1);

    remote.up();
    expect((await attaching).statusCode).toBeGreaterThanOrEqual(400);
  }, 40_000);

  it("UC-003/RULE-02 two repositories attached at once are both there; of two whose folders overlap, one is refused", async () => {
    await emptyWorkspace("twice");
    for (const name of ["twice-a", "twice-b", "twice-c"]) await remote.repo(name, { "index.md": `# ${name}\n` });
    const apart = await Promise.all([attach("twice", "a", "twice-a"), attach("twice", "b", "twice-b")]);
    expect(apart.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await pages("twice")).toEqual(["a/index", "b/index"]);
    const overlapping = await Promise.all([attach("twice", "c", "twice-c"), attach("twice", "c/inside", "twice-a")]);
    expect(overlapping.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  }, 30_000);
});

describe("H14.5 pages of the root's repository in a folder where another one is shown", () => {
  it("UC-003/AC9 a pull that brings services/billing/old.md: the billing repository's pages are shown, old.md isn't, and the root's has a warning with the folder until it is gone", async () => {
    await workspace("both");
    const shown = (await pages("both")).filter((p) => p.startsWith(`${BILLING}/`));
    expect(shown).toContain(`${BILLING}/setup`);
    // services/billing-notes only starts like the folder: its page is shown and is no reason for a warning.
    const head = await remote.commit(teamOf("both"), { [`${BILLING}/old.md`]: "# Old\n\nThe narwhalish way.\n", "services/billing-notes/a.md": "# Notes\n" });
    const res = await pullRoot("both");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ result: "updated", head });

    const now = await pages("both");
    expect(now.filter((p) => p.startsWith(`${BILLING}/`))).toEqual(shown);
    expect(now).toContain("services/billing-notes/a");
    expect((await read("both", `${BILLING}/setup`)).text).toBe(SETUP);
    expect((await admin({ method: "GET", url: guideUrl("both", `${BILLING}/old`) })).statusCode).toBe(404);
    expect((await search("narwhalish")).total).toBe(0);

    const root = await sourceAt("both", "");
    expect(root.warning, "the warning of the root's repository").toEqual(expect.stringContaining(BILLING));
    expect(root.lastError).toBeNull();
    expect((await sourceAt("both", BILLING)).warning).toBeNull();
    const one = await admin({ method: "GET", url: "/api/workspaces/both/source" });
    expect(one.json().source.warning).toBe(root.warning);

    await remote.commit(teamOf("both"), { [`${BILLING}/old.md`]: null });
    expect((await pullRoot("both")).statusCode).toBe(200);
    expect((await sourceAt("both", "")).warning).toBeNull();
  }, 30_000);
});

// Last: they restart the hub with a short interval.
describe("H14.5 the schedule", () => {
  beforeAll(async () => {
    await hub.close();
    await open(0.3);
  }, 60_000);

  it("UC-003/1a a change pushed to a repository at a folder is shown with no call to the hub", async () => {
    await workspace("timed");
    const head = await remote.commit(billingOf("timed"), { "docs/setup.md": "# Setup v2\n" });
    await vi.waitFor(async () => expect((await read("timed", `${BILLING}/setup`)).text).toBe("# Setup v2\n"), { timeout: 10_000, interval: 100 });
    await vi.waitFor(async () => expect(await sourceAt("timed", BILLING)).toMatchObject({ head, lastError: null }), { timeout: 5_000, interval: 100 });
  }, 30_000);

  it("UC-003/RULE-02 at most 4 scheduled pulls run at once, and the others get their turn", async () => {
    await emptyWorkspace("six");
    const names = Array.from({ length: 6 }, (_, i) => `six-${i + 1}`);
    for (const name of names) {
      await remote.repo(name, { "index.md": `# ${name}\n` });
      await attached("six", `services/${name}`, name);
    }
    remote.hang(...names);
    await hanging(4);
    // Several more rounds of the schedule.
    for (let i = 0; i < 10; i++) {
      await sleep(100);
      expect(remote.held(), "scheduled pulls at once").toBeLessThanOrEqual(4);
    }
    const heads = new Map<string, string>();
    for (const name of names) heads.set(name, await remote.commit(name, { "index.md": `# ${name} v2\n` }));
    remote.up();
    for (const name of names) {
      await vi.waitFor(async () => expect((await sourceAt("six", `services/${name}`)).head).toBe(heads.get(name)), { timeout: 10_000, interval: 100 });
    }
  }, 60_000);
});
