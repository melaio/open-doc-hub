// US-H11.5: a spec repository's open pull requests that match its branch rules (SCR-SPEC-PULLS; API-SPECPULL-LIST), and the
// rules (SCR-MANAGE-SPECREPOS; API-SPECRULE-LIST, API-SPECRULE-SET, API-SPECRULE-PREVIEW). Rules only filter the list.
// US-H11.6: and what one of them changes in the specs (SCR-SPEC-PULL; API-SPECPULL-GET), whether or not a rule matches it.
// US-H11.8: and its approval with a member's own forge account (API-SPECPULL-APPROVE).
import { asc, eq } from "drizzle-orm";
import type { GitRunner } from "@beepost-hub/specs";
import type { Database } from "../db";
import { BranchMoved, type Approval, type Forges, type ForgeKind, type ForgePull, type ForgeRepo, type PullState } from "../forge";
import type { ForgeAccounts } from "../forge/accounts";
import { HubError } from "../storage/errors";
import { approvedFiles } from "./approve";
import { changesBetween, type SpecChanges } from "./changes";
import type { SpecRepos } from "./repos";

const MAX_RULES = 50;
const MAX_PATTERN = 255;
const COMMIT = /^[0-9a-f]{40,64}$/;
/** Calls to a forge at once, per request. */
const AT_ONCE = 8;
/** Pull requests whose changed specs are kept: the oldest one goes first. */
const MAX_KEPT = 2_000;

/** Branch patterns: `*` matches any text, `/` too (AC2). */
export interface SpecRule { source: string; target: string }
export interface PullMatch {
  number: number;
  title: string;
  author: string;
  source: string;
  target: string;
  /** The specs' folders it changes, and the files it changes right under specs/; empty: it changes nothing there. */
  specs: string[];
}
export interface PullRow extends PullMatch { approval: Approval }
/** AC7: why a repository has no pull requests here: its host, or a deploy key where a token is needed. */
export interface Unavailable { why: "host" | "token"; message: string }
/** US-H11.6 (API-SPECPULL-GET). */
export interface PullView extends Omit<PullMatch, "specs">, SpecChanges {
  forge: ForgeKind;
  /** Its page on the forge. */
  url: string;
  /** Its source branch is in another repository. */
  fork: boolean;
  state: PullState;
  /** AC4: the commit that was read, the source branch's last one. */
  commit: string;
  approvers: string[];
}
/** US-H11.8 (API-SPECPULL-APPROVE). */
export interface Approved {
  /** The commit that is approved, or waits for it. */
  commit: string;
  /** This call wrote it. */
  written: boolean;
  /** AC5: why the forge didn't take the approval. */
  refused: string | null;
}
interface Found<T> { forge: ForgeKind | null; unavailable: Unavailable | null; pulls: T[] }

/** A pull request a rule matches, and what it changes under specs/. */
interface Match { pull: ForgePull; specs: string[] }
const viewOf = ({ pull: p, specs }: Match): PullMatch => ({ number: p.number, title: p.title, author: p.author, source: p.source, target: p.target, specs });

/** Whether `text` is all of `pattern`. It goes back only to the last `*`, so no pattern takes long. */
export function matches(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, from = 0;
  while (t < text.length) {
    if (pattern[p] === "*") {
      star = p++;
      from = t;
    } else if (pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star >= 0) {
      p = star + 1;
      t = ++from;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** `specs/<folder>`, `specs/_archive/<folder>`, or the file itself when it is in no spec's folder. */
function specsOf(files: string[]): string[] {
  const found = files.filter((f) => f.startsWith("specs/")).map((f) => {
    const parts = f.split("/");
    const depth = parts[1] === "_archive" ? 3 : 2;
    return parts.length > depth ? parts.slice(0, depth).join("/") : f;
  });
  return [...new Set(found)].sort();
}

function ruleOf(value: unknown): SpecRule {
  const rule = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const pattern = (key: "source" | "target"): string => {
    const text = typeof rule[key] === "string" ? rule[key].trim() : "";
    if (!text || text.length > MAX_PATTERN) throw new HubError(400, `a rule's ${key} is a branch name or pattern of 1 to ${MAX_PATTERN} characters`);
    return text;
  };
  return { source: pattern("source"), target: pattern("target") };
}

/** `task` for each item, AT_ONCE at a time, in the items' order. */
async function each<T, R>(items: T[], task: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await task(items[i]!);
    }
  }));
  return out;
}

export class SpecPulls {
  /** The changed specs by repository, pull request, commit and target branch, to spare the forge's rate limit. */
  private readonly changed = new Map<string, string[]>();

  constructor(private readonly database: Database, private readonly repos: SpecRepos, private readonly forges: Forges, private readonly accounts: ForgeAccounts) {}

  /** API-SPECRULE-LIST. */
  async rules(ws: unknown, id: string): Promise<{ rules: SpecRule[] }> {
    await this.repos.access(ws, id);
    return { rules: await this.rulesOf(id) };
  }

  /** API-SPECRULE-SET: replaces the repository's rules, in this order. */
  async setRules(ws: unknown, id: string, body: unknown): Promise<{ rules: SpecRule[] }> {
    await this.repos.access(ws, id);
    const input = (body as { rules?: unknown } | null | undefined)?.rules;
    if (!Array.isArray(input) || input.length > MAX_RULES) throw new HubError(400, `rules is a list of at most ${MAX_RULES} { source, target }`);
    const rules = input.map(ruleOf);
    await this.database.batch([
      { sql: "DELETE FROM spec_rules WHERE spec_repo_id = ?", params: [id] },
      ...rules.map((r, i) => ({ sql: "INSERT INTO spec_rules (spec_repo_id, position, source, target) VALUES (?, ?, ?, ?)", params: [id, i, r.source, r.target] })),
    ]);
    return { rules };
  }

  /** AC5 (API-SPECRULE-PREVIEW): the open pull requests a rule matches, those that change no spec too; nothing is saved. */
  async preview(ws: unknown, id: string, body: unknown): Promise<Found<PullMatch>> {
    const rule = ruleOf(body);
    return this.find(ws, id, async (repo) => (await this.matching(id, repo, [rule])).map(viewOf));
  }

  /**
   * API-SPECPULL-LIST: the open pull requests that match a rule and, unless `all`, change a file under specs/ (AC1, AC2, AC4);
   * without a rule every one that changes such a file (AC3).
   */
  async list(ws: unknown, id: string, all: boolean): Promise<Found<PullRow> & { rules: SpecRule[] }> {
    const { rules } = await this.rules(ws, id);
    const found = await this.find(ws, id, async (repo) => {
      const pulls = await this.matching(id, repo, rules.length ? rules : [{ source: "*", target: "*" }]);
      const shown = all && rules.length ? pulls : pulls.filter((m) => m.specs.length > 0);
      return each(shown, async (m) => ({ ...viewOf(m), approval: await repo.approval(m.pull) }));
    });
    return { ...found, rules };
  }

  /** US-H11.6/AC5: the source branch's last commit, as the forge says it. */
  async head(ws: unknown, id: string, number: string): Promise<{ commit: string }> {
    return { commit: (await this.pull(ws, id, number)).pull.head };
  }

  /** US-H11.6 (API-SPECPULL-GET): what pull request `number` changes in the specs; no rule is asked (AC6). */
  async view(ws: unknown, id: string, number: string): Promise<PullView> {
    const { repo, pull } = await this.pull(ws, id, number);
    const { run, base } = await this.fetched(ws, id, repo, pull);
    const [approvers, changes] = await Promise.all([repo.approvers(pull.number), changesBetween(run, base, pull.head)]);
    return {
      forge: repo.kind, url: repo.page(pull.number), number: pull.number, title: pull.title, author: pull.author,
      source: pull.source, target: pull.target, fork: pull.fork, state: pull.state, commit: pull.head, approvers, ...changes,
    };
  }

  /**
   * US-H11.8 (API-SPECPULL-APPROVE), `body` { commit, specs }: marks the drafts among `specs`, folders the pull request changes,
   * approved in one commit on `commit`, the one the member read, and approves the pull request there; all as the member's
   * account. Without a draft it approves `commit` itself (AC3), which is also how an approval that was refused is tried again.
   */
  async approve(ws: unknown, id: string, number: string, userId: string, body: unknown): Promise<Approved> {
    const { repo, pull, project } = await this.pull(ws, id, number);
    const { commit, specs } = (body ?? {}) as { commit?: unknown; specs?: unknown };
    if (typeof commit !== "string" || !COMMIT.test(commit)) throw new HubError(400, "commit is the id of the commit being read");
    if (!Array.isArray(specs)) throw new HubError(400, "specs is a list of the specs' folders");
    if (pull.fork) throw new HubError(409, "this pull request comes from a fork: the hub can't write to its branch");
    if (pull.state !== "open") throw new HubError(409, `this pull request is ${pull.state}`);
    if (pull.head !== commit) throw new BranchMoved();

    const { run, base } = await this.fetched(ws, id, repo, pull);
    const changed = new Set((await changesBetween(run, base, commit)).specs.filter((s) => s.change !== "removed").map((s) => s.path));
    const other = specs.find((s) => !changed.has(s));
    if (other !== undefined) throw new HubError(400, `this pull request changes no spec ${String(other)}`);
    const { files, names } = await approvedFiles(run, commit, new Set(specs as string[]));

    const as = <T>(use: (mine: ForgeRepo) => Promise<T>): Promise<T> =>
      this.accounts.withToken(userId, repo.kind, (token) => use(this.forges.open(repo.kind, project, token)));
    const { login } = await this.accounts.withToken(userId, repo.kind, (token) => this.forges.profile(repo.kind, token));
    // Known before the commit is written; GitLab has a setting for it, so there its own answer counts.
    if (repo.kind === "github" && login.toLowerCase() === pull.author.toLowerCase()) throw new HubError(409, "this is your own pull request: GitHub doesn't let its author approve it");
    if (!files.length) return { commit, written: false, refused: await as((mine) => mine.approve(pull.number, commit, false)) };

    const tree = (await run(["rev-parse", `${commit}^{tree}`])).trim();
    const written = await as(async (mine) => {
      await mine.checkPush(pull.source, login);
      return mine.commit({ branch: pull.source, head: commit, tree, message: `Approve ${names.join(", ")}`, files });
    });
    try {
      return { commit: written, written: true, refused: await as((mine) => mine.approve(pull.number, written, true)) };
    } catch (e) {
      // The commit is there, whatever went wrong after it.
      if (e instanceof HubError) return { commit: written, written: true, refused: e.message };
      throw e;
    }
  }

  /** Brings the pull request's last commit to the clone; base: where its branch parted from the target. */
  private async fetched(ws: unknown, id: string, repo: ForgeRepo, pull: ForgePull): Promise<{ run: GitRunner; base: string }> {
    if (!COMMIT.test(pull.head)) throw new HubError(503, "the forge is still preparing this pull request: try again in a moment");
    const target = `refs/heads/${pull.target}`;
    await this.repos.ensure(ws, id, repo.ref(pull.number), [pull.head, target]);
    const { run } = await this.repos.reader(ws, id);
    const base = (await run(["merge-base", target, pull.head]).catch(() => {
      throw new HubError(422, `this pull request has no commit in common with ${pull.target}`);
    })).trim();
    return { run, base };
  }

  private async pull(ws: unknown, id: string, number: string): Promise<{ repo: ForgeRepo; project: string; pull: ForgePull }> {
    const { repo, project = "", unavailable } = await this.open(ws, id);
    if (!repo) throw new HubError(409, unavailable!.message);
    if (!/^[1-9]\d{0,8}$/.test(number)) throw new HubError(404, `no pull request ${number}`);
    return { repo, project, pull: await repo.pull(Number(number)) };
  }

  private async find<T>(ws: unknown, id: string, read: (repo: ForgeRepo) => Promise<T[]>): Promise<Found<T>> {
    const { repo, forge, unavailable } = await this.open(ws, id);
    return { forge, unavailable, pulls: repo ? await read(repo) : [] };
  }

  /** The repository on its forge, or why it can't be asked there. */
  private async open(ws: unknown, id: string): Promise<Omit<Found<never>, "pulls"> & { repo?: ForgeRepo; project?: string }> {
    const { url, credential, token } = await this.repos.access(ws, id);
    const at = this.forges.find(url);
    if (!at) {
      const host = /^(?:[a-z]+:\/\/)?(?:[^@/]+@)?([^/:]+)/.exec(url)?.[1] ?? url;
      return { forge: null, unavailable: { why: "host", message: `The hub reads pull requests from ${this.forges.hosts}; this repository is on ${host}.` } };
    }
    if (credential === "ssh") {
      return { forge: at.kind, unavailable: { why: "token", message: "A deploy key can't read pull requests: attach the repository by its https:// URL with a token." } };
    }
    return { forge: at.kind, unavailable: null, project: at.project, repo: this.forges.open(at.kind, at.project, token) };
  }

  private async matching(id: string, repo: ForgeRepo, rules: SpecRule[]): Promise<Match[]> {
    const pulls = (await repo.openPulls()).filter((p) => rules.some((r) => matches(r.source, p.source) && matches(r.target, p.target)));
    return each(pulls, async (pull) => ({ pull, specs: await this.specsIn(id, repo, pull) }));
  }

  private async specsIn(id: string, repo: ForgeRepo, p: ForgePull): Promise<string[]> {
    const key = [id, p.number, p.head, p.target].join(" ");
    const kept = this.changed.get(key);
    if (kept) return kept;
    const specs = specsOf(await repo.files(p.number));
    // GitLab has no commit yet for a request it is still preparing.
    if (p.head) this.changed.set(key, specs);
    if (this.changed.size > MAX_KEPT) this.changed.delete(this.changed.keys().next().value!);
    return specs;
  }

  private async rulesOf(id: string): Promise<SpecRule[]> {
    const r = this.database.t.specRules;
    return this.database.db.select({ source: r.source, target: r.target }).from(r).where(eq(r.specRepoId, id)).orderBy(asc(r.position));
  }
}
