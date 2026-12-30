// The cookie jar (US-P20.3.4). The core keeps a jar per environment and profile (in the Keychain) and sends its
// cookies as RFC 6265 says; a flow can run with a jar of its own, cleared when the run ends. Here: which jar a run
// uses, and bee.cookies — what a script reads in the jar and changes in it.
import type { BeeCookie, BeeCookieEdit } from "../types";

/** The jar of an environment and profile (none: ""). */
export const jarKey = (envId?: string, profileId?: string) => `${envId ?? ""}:${profileId ?? ""}`;
/** A flow run's own jar, per profile — kept in memory only. */
export const runJar = (runId: string, profileId?: string) => `run:${runId}:${profileId ?? ""}`;

/** The jars a run uses, by profile: the environment's — or, own (a flow set to its own jar per run), fresh ones
 *  that done() clears once the run ends. */
export function runJars(envId: string | undefined, own: boolean, clear: (jar: string) => Promise<unknown>) {
  const run = crypto.randomUUID(), used = new Set<string>();
  const of = (p?: string) => { if (!own) return jarKey(envId, p); const k = runJar(run, p); used.add(k); return k; };
  return { of, done: () => Promise.all([...used].map((k) => clear(k).catch(() => undefined))) };
}

export const sameCookie = (a: BeeCookie, b: BeeCookie) => a.name === b.name && a.domain === b.domain && a.path === b.path;
const live = (c: BeeCookie, now: number) => !c.expires || c.expires > now;

/** What bee.cookies.set() takes besides the name and value (domain: the request's host unless it says). */
export interface CookieOpts { domain?: string; path?: string; expires?: number | string | Date; maxAge?: number; secure?: boolean; httpOnly?: boolean }

/** bee.cookies in a script: get, has and all read the jar as it was when the script started, with what it set since;
 *  set and clear are kept in edit(), applied to the jar once the script ends. host: the request's (none: "", and
 *  set() needs a domain). */
export function scriptCookies(start: BeeCookie[], host: string, now = Date.now()) {
  let list = start.filter((c) => live(c, now));
  const e: BeeCookieEdit = {};
  const api = {
    get: (name: string) => list.find((c) => c.name === name)?.value,
    has: (name: string) => list.some((c) => c.name === name),
    all: () => list.map((c) => ({ ...c })),
    set(name: string, value: unknown, o: CookieOpts = {}) {
      const domain = (o.domain ?? host).trim().replace(/^\./, "").toLowerCase();
      if (!name || !domain) throw new Error("bee.cookies.set(name, value, { domain }) — it needs a name, and a domain when there's no request");
      const expires = o.maxAge !== undefined ? now + o.maxAge * 1000 : o.expires !== undefined ? new Date(o.expires).getTime() : undefined;
      if (expires !== undefined && !Number.isFinite(expires)) throw new Error(`bee.cookies.set: ${String(o.expires)} isn't a date`);
      const c: BeeCookie = { name, value: String(value), domain, path: o.path || "/", hostOnly: !o.domain, expires: expires === undefined ? undefined : Math.max(1, expires), secure: o.secure, httpOnly: o.httpOnly };
      list = list.filter((x) => !sameCookie(x, c));
      if (live(c, now)) list.push(c);
      e.set = [...(e.set ?? []).filter((x) => !sameCookie(x, c)), c];
    },
    /** One name's cookies, or (no name) the whole jar. */
    clear(name?: string) {
      if (name === undefined) { list = []; e.clear = true; e.set = []; e.remove = []; return; }
      e.remove = [...(e.remove ?? []), ...list.filter((c) => c.name === name)];
      e.set = (e.set ?? []).filter((c) => c.name !== name);
      list = list.filter((c) => c.name !== name);
    },
  };
  return { api, edit: (): BeeCookieEdit | undefined => (e.clear || e.remove?.length || e.set?.length ? e : undefined) };
}

/** An edit applied to a list of cookies, as the core does it (the browser preview's jars). */
export function applyEdit(list: BeeCookie[], e: BeeCookieEdit, now = Date.now()): BeeCookie[] {
  let out = e.clear ? [] : [...list];
  for (const r of e.remove ?? []) out = out.filter((c) => !sameCookie(c, r));
  for (const s of e.set ?? []) {
    const c = { ...s, domain: s.domain.replace(/^\./, "").toLowerCase(), path: s.path?.startsWith("/") ? s.path : "/" };
    out = out.filter((x) => !sameCookie(x, c));
    if (live(c, now)) out.push({ ...c, created: c.created ?? now });
  }
  return out.filter((c) => live(c, now));
}

/** The host a script's cookies are set for: its request's. */
export function hostOf(url?: string): string {
  try { return url ? new URL(url.includes("://") ? url : "http://" + url).hostname : ""; } catch { return ""; }
}

// A response's Set-Cookie, as its Cookies tab shows it (US-P114.2.1): read from the headers only — no request,
// the jar untouched.

/** A cookie a response sets, its attributes as written (missing: undefined). */
export interface SetCookie { name: string; value: string; domain?: string; path?: string; expires?: string; maxAge?: string; secure: boolean; httpOnly: boolean; sameSite?: string }

/** Where a header holding several cookies (joined with ",") starts the next one: a comma before `name=`. The comma
 *  in "Expires=Wed, 21 Oct 2025 07:28:00 GMT" is followed by " 21 Oct", no `name=`, so it stays in its cookie. */
const NEXT_COOKIE = /,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/;

/** The cookies one Set-Cookie value holds (usually one). */
export const splitSetCookie = (value: string): string[] => value.split(NEXT_COOKIE).map((s) => s.trim()).filter(Boolean);

/** One cookie's line: name=value, then its attributes (names in any case). No "=" in the pair: not a cookie. */
export function parseSetCookie(line: string): SetCookie | undefined {
  const [pair, ...attrs] = line.split(";");
  const eq = pair.indexOf("=");
  if (eq < 0) return undefined;
  const c: SetCookie = { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), secure: false, httpOnly: false };
  for (const a of attrs) {
    const i = a.indexOf("=");
    const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase(), v = i < 0 ? "" : a.slice(i + 1).trim();
    if (k === "domain") c.domain = v || undefined;
    else if (k === "path") c.path = v || undefined;
    else if (k === "expires") c.expires = v || undefined;
    else if (k === "max-age") c.maxAge = v || undefined;
    else if (k === "secure") c.secure = true;
    else if (k === "httponly") c.httpOnly = true;
    else if (k === "samesite") c.sameSite = v || undefined;
  }
  return c;
}

/** The cookies a response sets: every Set-Cookie header, in order. */
export function responseCookies(headers?: { name: string; value: string }[]): SetCookie[] {
  return (headers ?? []).filter((h) => h.name.toLowerCase() === "set-cookie")
    .flatMap((h) => splitSetCookie(h.value)).map(parseSetCookie).filter((c): c is SetCookie => !!c);
}

/** The ones whose name or value has q in it (any case); empty q: all. */
export function filterCookies(list: SetCookie[], q: string): SetCookie[] {
  const s = q.trim().toLowerCase();
  return s ? list.filter((c) => c.name.toLowerCase().includes(s) || c.value.toLowerCase().includes(s)) : list;
}

export const COOKIE_COLS = ["Name", "Value", "Domain", "Path", "Expires", "Secure", "HttpOnly", "SameSite"] as const;

/** A cookie as the table's cells, in COOKIE_COLS' order: a missing attribute is "—"; no Expires (nor Max-Age) is "session". */
export function cookieRow(c: SetCookie): string[] {
  const dash = (v?: string) => v || "—";
  const expires = c.expires ?? (c.maxAge !== undefined ? `Max-Age=${c.maxAge}` : "session");
  return [c.name, c.value, dash(c.domain), dash(c.path), expires, c.secure ? "✓" : "—", c.httpOnly ? "✓" : "—", dash(c.sameSite)];
}
