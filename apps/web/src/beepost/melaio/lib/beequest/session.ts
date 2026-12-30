// US-P20.3.3: an interactive WebSocket / SSE session's log: what it keeps (the newest LOG_MAX messages), what a
// filter shows, a message pretty-printed, and the log as a JSON file.
import type { BeeStreamMsg } from "../types";

/** The messages a session's log keeps; older ones go (counted in dropped). */
export const LOG_MAX = 20_000;
/** A message in the log: n is its number in the session (a stable key, and what an export lists). */
export interface LogMsg extends BeeStreamMsg { n: number }
export interface Log { msgs: LogMsg[]; dropped: number; next: number }
export const emptyLog = (): Log => ({ msgs: [], dropped: 0, next: 1 });

export function appendLog(log: Log, msgs: BeeStreamMsg[], max = LOG_MAX): Log {
  if (!msgs.length) return log;
  let n = log.next;
  const all = log.msgs.concat(msgs.map((m) => ({ ...m, n: n++ })));
  const over = Math.max(0, all.length - max);
  return { msgs: over ? all.slice(over) : all, dropped: log.dropped + over, next: n };
}

export type DirFilter = "all" | "in" | "out";
/** The messages holding q (any case; an SSE event's name too), going one way or both. */
export function filterLog(msgs: LogMsg[], q: string, dir: DirFilter = "all"): LogMsg[] {
  const t = q.trim().toLowerCase();
  if (!t && dir === "all") return msgs;
  return msgs.filter((m) => (dir === "all" || m.dir === dir) && (!t || m.data.toLowerCase().includes(t) || (m.event ?? "").toLowerCase().includes(t)));
}

/** A message's text as shown: JSON pretty-printed when asked (and it is JSON), anything else as it is. */
export function shown(m: BeeStreamMsg, pretty: boolean): { text: string; json: boolean } {
  const s = m.data.trim();
  if (!m.binary && !m.control && (s.startsWith("{") || s.startsWith("["))) {
    try { const v: unknown = JSON.parse(s); return { text: pretty ? JSON.stringify(v, null, 2) : m.data, json: true }; } catch { /* not JSON */ }
  }
  return { text: m.data, json: false };
}

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`);
/** A message's time, to the millisecond (local). */
export function fmtClock(at: number): string {
  const d = new Date(at), p = (x: number, w = 2) => String(x).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export interface LogMeta { name: string; url: string; kind: "ws" | "sse"; openedAt?: number; closedAt?: number; reason?: string; code?: number; /** values masked in the file */ secrets?: string[] }
const hide = (s: string, secrets: string[] = []) => secrets.reduce((t, v) => (v.length < 3 ? t : t.split(v).join("••••")), s);
const iso = (t?: number) => (t ? new Date(t).toISOString() : undefined);

/** The log as a JSON file: the session (what, where, when, why it ended) and each message, secrets masked. */
export function exportLog(meta: LogMeta, log: Log): string {
  return JSON.stringify({
    request: meta.name, url: hide(meta.url, meta.secrets), kind: meta.kind,
    openedAt: iso(meta.openedAt), closedAt: iso(meta.closedAt), closeReason: meta.reason, closeCode: meta.code,
    dropped: log.dropped || undefined,
    messages: log.msgs.map((m) => ({
      n: m.n, dir: m.dir, at: iso(m.at), size: m.size,
      ...(m.control ? { control: true } : {}), ...(m.event ? { event: m.event } : {}), ...(m.id ? { id: m.id } : {}),
      ...(m.binary ? { binary: true, base64: m.data } : { data: hide(m.data, meta.secrets) }),
    })),
  }, null, 2) + "\n";
}

export const exportName = (name: string) => `${name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "session"}-log.json`;
