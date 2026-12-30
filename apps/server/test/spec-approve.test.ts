// US-H11.8 — approving the specs of a pull request (API-SPECPULL-APPROVE) through the hub's HTTP API, against a fake GitHub and
// a fake GitLab that keep a real git repository (testdata/fake-repo.ts): AC1–AC7, and on GitLab a commit that slips in between
// the check and the hub's own. Who may call it: roles.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addUser, startHub, type Hub } from "./hub";
import { Browser, KINDS, LABEL, OCTO, startForges, type Account, type FakeForges } from "./testdata/fake-forge";
import { emailOf, FakeRepo, PROTECTED, REFUSAL, REPO_TOKEN, type Pull } from "./testdata/fake-repo";

/**
 * API-SPECPULL-APPROVE's answer: the commit that has the approval, or waits for it; whether this call wrote it; and why the
 * forge refused the approval. When the branch moved: a 409 with `moved`, and `written`, a commit that was written all the same.
 */
interface Approved { commit: string; written: boolean; refused: string | null }

const HEXA: Account = { id: 8, login: "hexa", name: "Hexa", avatarUrl: "" };
const spec = (id: string, status: string, text = "Words."): string => `---\nid: ${id}\ntitle: The ${id}\nstatus: ${status}\n---\n# ${id}\n\n${text}\n`;
const ALPHA = "specs/A1-alpha";
const BETA = "specs/B2-beta";
const GAMMA = "specs/C3-gamma";
/** A draft on main that no pull request changes. */
const DELTA = "specs/D4-delta";
const FILES = { [`${ALPHA}/spec.md`]: spec("A1", "draft"), [`${BETA}/spec.md`]: spec("B2", "draft"), [`${GAMMA}/spec.md`]: spec("C3", "approved") };
const approvedText = (text: string): string => text.replace("status: draft", "status: approved");

let forges: FakeForges;
let hub: Hub;
let root = "";
const repos = {} as Record<(typeof KINDS)[number], FakeRepo>;
/** The attached repository's path in the hub's API. */
const bases = {} as Record<(typeof KINDS)[number], string>;
let n = 0;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-approve-"));
  forges = await startForges();
  // No scheduled fetch: the hub has a commit made since the attach only if approving fetches it.
  hub = await startHub(undefined, forges.options);
  for (const kind of KINDS) {
    repos[kind] = new FakeRepo(forges[kind], root);
    await repos[kind].init({ [`${DELTA}/spec.md`]: spec("D4", "draft"), "README.md": "Read me.\n" });
    const ws = await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: kind } });
    expect(ws.statusCode, ws.body).toBe(201);
    const res = await hub.app.inject({ method: "POST", url: `/api/workspaces/${kind}/spec-repos`, payload: { url: repos[kind].url, credential: "token", token: REPO_TOKEN } });
    expect(res.statusCode, res.body).toBe(201);
    bases[kind] = `/api/workspaces/${kind}/spec-repos/${res.json().id}`;
  }
}, 60_000);
beforeEach(() => {
  for (const kind of KINDS) {
    forges[kind].reset();
    repos[kind].reset();
  }
});
afterAll(async () => {
  await hub?.close();
  await forges?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

describe.each(KINDS)("US-H11.8 approving on %s", (kind) => {
  /** A viewer of the workspace, with `account` connected; null: with none. */
  async function member(account: Account | null = OCTO): Promise<Browser> {
    const user = await addUser(hub, `approver${++n}@hub.test`, "viewer", kind);
    const browser = new Browser(hub.raw);
    await browser.signIn(user.email, user.password);
    if (account) {
      forges[kind].account = account;
      await browser.connect(forges[kind]);
    }
    return browser;
  }
  const open = (files: Record<string, string> = FILES, patch: Partial<Pull> = {}) => repos[kind].open(++n, files, patch);
  const post = (browser: Browser, p: Pull, payload: Record<string, unknown>) =>
    browser.send({ method: "POST", url: `${bases[kind]}/pulls/${p.number}/approve`, payload });
  async function approve(browser: Browser, p: Pull, commit: string, specs: string[]): Promise<Approved> {
    const res = await post(browser, p, { commit, specs });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  }
  /** Approving answers `status`, and the branch and the approvals stay as they were. */
  async function refused(browser: Browser, p: Pull, payload: Record<string, unknown>, status: number): Promise<{ error: string; moved?: boolean; written?: string }> {
    const before = await repos[kind].head(p);
    const res = await post(browser, p, payload);
    expect(res.statusCode, res.body).toBe(status);
    expect(res.headers["x-api-id"]).toBe("API-SPECPULL-APPROVE");
    expect(await repos[kind].head(p)).toBe(before);
    expect(p.approvals).toEqual([]);
    return res.json();
  }
  const changed = async (from: string, to: string) => (await repos[kind].read(["diff", "--numstat", from, to])).split("\n");
  const parents = (commit: string) => repos[kind].read(["log", "-1", "--format=%P", commit]);

  it("AC1: writes one commit that changes only the status line, as the member's account, and approves that commit", async () => {
    const p = await open();
    const head = await repos[kind].head(p);
    const browser = await member();
    const res = await post(browser, p, { commit: head, specs: [ALPHA] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPECPULL-APPROVE");

    const now = await repos[kind].head(p);
    expect(res.json()).toEqual({ commit: now, written: true, refused: null });
    expect(await repos[kind].read(["rev-parse", `refs/heads/${p.source}`])).toBe(now);
    expect(await parents(now)).toBe(head);
    expect(await changed(head, now)).toEqual([`1\t1\t${ALPHA}/spec.md`]);
    expect(await repos[kind].text(now, `${ALPHA}/spec.md`)).toBe(approvedText(FILES[`${ALPHA}/spec.md`]!));
    expect(await repos[kind].read(["log", "-1", "--format=%an <%ae>", now])).toBe(`${OCTO.name} <${emailOf(OCTO)}>`);
    expect(p.approvals).toEqual([{ login: OCTO.login, commit: now }]);

    const view = await browser.get(`${bases[kind]}/pulls/${p.number}`);
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json()).toMatchObject({ commit: now, approvers: [OCTO.login], state: "open" });
    expect(view.json().specs.find((s: { path: string }) => s.path === ALPHA).status).toBe("approved");
  });

  it("AC1: keeps the rest of the file byte for byte: line ends, accents, a missing last line end, and the same words in the body", async () => {
    const text = "---\r\nid: A1\r\ntitle: Đặc tả\r\nstatus: draft\r\nowner: duke\r\n---\r\n# A1 — Đặc tả\r\n\r\nstatus: draft\r\n\r\nHết.";
    const p = await open({ [`${ALPHA}/spec.md`]: text });
    const { commit } = await approve(await member(), p, await repos[kind].head(p), [ALPHA]);
    expect(await repos[kind].text(commit, `${ALPHA}/spec.md`)).toBe(approvedText(text));
  });

  it("AC1: approves with a token that had to be refreshed, with one commit", async () => {
    const p = await open();
    const head = await repos[kind].head(p);
    const browser = await member();
    forges[kind].revokeAccess();
    const { commit } = await approve(browser, p, head, [ALPHA]);
    expect(await parents(commit)).toBe(head);
    expect(p.approvals).toEqual([{ login: OCTO.login, commit }]);
  });

  it.runIf(kind === "gitlab")("AC1: waits for the merge request to have the new commit, which GitLab does a moment later", async () => {
    const p = await open();
    const browser = await member();
    const head = await repos[kind].head(p);
    repos[kind].lag = 1;
    const { commit, refused: reason } = await approve(browser, p, head, [ALPHA]);
    expect(reason).toBeNull();
    expect(p.approvals).toEqual([{ login: OCTO.login, commit }]);
  });

  it("AC2: several specs go into one commit, and a draft that wasn't selected stays one", async () => {
    const files = { ...FILES, "specs/E5-epsilon/spec.md": spec("E5", "draft") };
    const p = await open(files);
    const head = await repos[kind].head(p);
    const { commit, written } = await approve(await member(), p, head, [ALPHA, BETA]);
    expect(written).toBe(true);
    expect(await parents(commit)).toBe(head);
    expect(await changed(head, commit)).toEqual([`1\t1\t${ALPHA}/spec.md`, `1\t1\t${BETA}/spec.md`]);
  });

  it("AC2: takes only the folders of specs the pull request changes, and the commit being read", async () => {
    const p = await open();
    const commit = await repos[kind].head(p);
    const browser = await member();
    for (const payload of [
      { commit, specs: [ALPHA, DELTA] }, { commit, specs: ["README.md"] }, { commit, specs: [`${ALPHA}/../B2-beta`] }, { commit, specs: ALPHA }, { commit },
      { specs: [ALPHA] }, { commit: "main", specs: [ALPHA] },
    ]) await refused(browser, p, payload, 400);
  });

  it.each([["an approved spec", [GAMMA]], ["no spec", []]])("AC3: with %s selected, approves the commit being read and writes none", async (_, specs) => {
    const p = await open();
    const head = await repos[kind].head(p);
    expect(await approve(await member(), p, head, specs)).toEqual({ commit: head, written: false, refused: null });
    expect(await repos[kind].head(p)).toBe(head);
    expect(p.approvals).toEqual([{ login: OCTO.login, commit: head }]);
  });

  it("AC4: when the branch moved past the commit being read, writes and approves nothing", async () => {
    const p = await open();
    const read = await repos[kind].head(p);
    const browser = await member();
    await repos[kind].push(p, { "README.md": "Newer.\n" });
    for (const specs of [[ALPHA], [GAMMA]]) {
      const out = await refused(browser, p, { commit: read, specs }, 409);
      expect(out).toMatchObject({ moved: true, error: expect.stringMatching(/changed/i) });
      expect(out.written).toBeUndefined();
    }
  });

  it("AC4: a commit that slips in between the check and the hub's own is kept, and nothing is approved", async () => {
    const p = await open();
    const read = await repos[kind].head(p);
    const browser = await member();
    let other = "";
    repos[kind].slip = async () => { other = await repos[kind].push(p, { "README.md": "Slipped in.\n" }); };
    const res = await post(browser, p, { commit: read, specs: [ALPHA] });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ moved: true, error: expect.stringMatching(/changed/i) });
    expect(other).not.toBe("");
    const now = await repos[kind].head(p);
    if (kind === "github") {
      // The branch isn't forced, so the hub's commit never gets on it.
      expect(now).toBe(other);
      expect(res.json().written).toBeUndefined();
    } else {
      // GitLab commits on top of it: the hub sees it afterwards, and says which commit it wrote.
      expect(await parents(now)).toBe(other);
      expect(res.json().written).toBe(now);
    }
    expect(await repos[kind].text(now, "README.md")).toBe("Slipped in.\n");
    expect(p.approvals).toEqual([]);
  });

  it("AC4: a commit that slips in and changes the same spec is not overwritten", async () => {
    const p = await open();
    const browser = await member();
    const newer = spec("A1", "draft", "Other words.");
    const read = await repos[kind].head(p);
    let other = "";
    repos[kind].slip = async () => { other = await repos[kind].push(p, { [`${ALPHA}/spec.md`]: newer }); };
    const res = await post(browser, p, { commit: read, specs: [ALPHA] });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().moved).toBe(true);
    expect(await repos[kind].head(p)).toBe(other);
    expect(p.approvals).toEqual([]);
  });

  it("AC5: tells the forge's reason when it refuses the approval, and approving again makes no second commit", async () => {
    const p = await open();
    const head = await repos[kind].head(p);
    const browser = await member();
    repos[kind].refuse = true;
    const first = await approve(browser, p, head, [ALPHA]);
    expect(first).toMatchObject({ commit: await repos[kind].head(p), written: true, refused: expect.stringContaining(REFUSAL[kind]) });
    expect(await parents(first.commit)).toBe(head);
    expect(p.approvals).toEqual([]);
    // GitLab refuses with the 401 of a rejected token: the account stays connected.
    const account = (await browser.get("/api/forge")).json().forges.find((f: { kind: string }) => f.kind === kind).account;
    expect(account).toMatchObject({ login: OCTO.login, disconnected: null });

    expect(await approve(browser, p, first.commit, [ALPHA])).toMatchObject({ commit: first.commit, written: false, refused: expect.stringContaining(REFUSAL[kind]) });
    repos[kind].refuse = false;
    expect(await approve(browser, p, first.commit, [ALPHA])).toEqual({ commit: first.commit, written: false, refused: null });
    expect(await repos[kind].head(p)).toBe(first.commit);
    expect(p.approvals).toEqual([{ login: OCTO.login, commit: first.commit }]);
  });

  it("AC5: a second member approves the commit that the first one could only write", async () => {
    const p = await open();
    repos[kind].refuse = true;
    const { commit } = await approve(await member(), p, await repos[kind].head(p), [ALPHA]);
    repos[kind].refuse = false;
    expect(await approve(await member(HEXA), p, commit, [ALPHA])).toEqual({ commit, written: false, refused: null });
    expect(p.approvals).toEqual([{ login: HEXA.login, commit }]);
  });

  it.each([
    ["from a fork", { fork: true }, /fork/i], ["closed", { state: "closed" }, /closed/i], ["merged", { state: "merged" }, /merged/i],
  ] as [string, Partial<Pull>, RegExp][])("AC6: refuses a pull request that is %s, with its reason, and the page is told", async (_, patch, reason) => {
    const p = await open(FILES, patch);
    const browser = await member();
    const { error, moved } = await refused(browser, p, { commit: await repos[kind].head(p), specs: [ALPHA] }, 409);
    expect(error).toMatch(reason);
    expect(moved).toBeUndefined();
    const view = await browser.get(`${bases[kind]}/pulls/${p.number}`);
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json()).toMatchObject({ fork: p.fork, state: p.state });
  });

  it(`AC6: ${kind === "github" ? "refuses the pull request's own author before it writes" : "leaves the merge request's own author to GitLab's rules"}`, async () => {
    const p = await open(FILES, { author: OCTO.login });
    const payload = { commit: await repos[kind].head(p), specs: [ALPHA] };
    const browser = await member();
    if (kind === "github") expect((await refused(browser, p, payload, 409)).error).toMatch(/own/i);
    else expect(await approve(browser, p, payload.commit, payload.specs)).toMatchObject({ written: true, refused: null });
  });

  it("AC7: a member whose role can't push writes nothing and is told which permission is missing", async () => {
    const p = await open();
    const browser = await member();
    repos[kind].denied.set(OCTO.login, "role");
    const { error } = await refused(browser, p, { commit: await repos[kind].head(p), specs: [ALPHA] }, 403);
    expect(error).toContain(LABEL[kind]);
    expect(error).toMatch(kind === "github" ? /write/i : /push/i);
  });

  it("AC7: a member whom a rule of the branch stops writes nothing and is told so", async () => {
    const p = await open();
    const browser = await member();
    repos[kind].denied.set(OCTO.login, "branch");
    const { error, moved } = await refused(browser, p, { commit: await repos[kind].head(p), specs: [ALPHA] }, 403);
    expect(error).toContain(kind === "github" ? PROTECTED : p.source);
    expect(moved).toBeUndefined();
  });

  it("AC8: without a connected account, writes nothing", async () => {
    const p = await open();
    await refused(await member(null), p, { commit: await repos[kind].head(p), specs: [ALPHA] }, 409);
  });
});
