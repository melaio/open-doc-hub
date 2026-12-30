// Beepost › a request's versions: its content as each save that changed it left it — by you, an AI or a restore —
// what each differs in from the request as it is now (or from the version before it), line by line, and Restore
// (kept as a new version, so it can be undone too).
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/ipc";
import type { BeeItem, BeeVersion } from "../../lib/types";
import { reqOf, type KV, type ReqData } from "../../lib/beequest/model";
import { sideBySide } from "../../lib/beequest/compare";
import { timeAgo } from "../../lib/util";
import { useApp } from "../../store/app";
import { useBee } from "../../store/beequest";
import { Dialog } from "../ssh/parts";

const SOURCE: Record<BeeVersion["source"], string> = { you: "You", ai: "AI", restore: "Restored", before: "Before the first change" };

const PARTS: [string, (r: ReqData) => unknown][] = [
  ["Method", (r) => r.method], ["URL", (r) => r.url], ["Params", (r) => r.params], ["Headers", (r) => r.headers],
  ["Body", (r) => r.body], ["Auth", (r) => r.auth], ["Before script", (r) => r.pre], ["After script", (r) => r.post],
  ["Examples", (r) => r.examples],
];
const KNOWN = new Set(["method", "url", "params", "headers", "body", "auth", "pre", "post", "examples"]);
const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
/** The rest of a request (timeout, redirects, proto, when-run…), its keys sorted: "Settings". */
const rest = (r: ReqData) => Object.fromEntries(Object.entries(r).filter(([k]) => !KNOWN.has(k)).sort(([a], [b]) => a.localeCompare(b)));

/** The parts of a request that differ between a and b, by name. */
function changed(a: ReqData, b: ReqData): string[] {
  const out = PARTS.filter(([, f]) => !same(f(a), f(b))).map(([n]) => n);
  if (!same(rest(a), rest(b))) out.push("Settings");
  return out;
}

// Past this many rows the diff stops.
const MAX_ROWS = 3000;

const indent = (s: string) => s.split("\n").map((l) => "  " + l);
const kvs = (l: KV[] | undefined) => (l ?? []).filter((x) => x.key || x.value).map((x) => `  ${x.off ? "# " : ""}${x.key}: ${x.value}`);
/** A value as text: a string as it is, anything else as JSON. */
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/** A request as text to diff line by line: method and URL, then each part under its name (only the ones it has), the
 *  body's and the scripts' text as written — not escaped in a JSON string. */
function asText(r: ReqData): string {
  const out = [`${r.method} ${r.url}`];
  const part = (name: string, lines: string[]) => { if (lines.length) out.push("", name, ...lines); };
  part("Params", kvs(r.params));
  part("Headers", kvs(r.headers));
  const b = r.body;
  if (b && b.mode && b.mode !== "none") {
    const lines: string[] = [];
    if (b.mode === "form") lines.push(...kvs(b.form));
    else if (b.mode === "multipart") lines.push(...(b.parts ?? []).map((p) => `  ${p.off ? "# " : ""}${p.key}: ${p.file ? "file " : ""}${p.value}${p.type ? ` (${p.type})` : ""}`));
    else if (b.mode === "binary") lines.push(`  file: ${b.file ?? ""}`);
    else if (b.text) lines.push(...indent(b.text));
    if (b.mode === "graphql") {
      if (b.variables?.trim()) lines.push("  variables:", ...indent(b.variables).map((l) => "  " + l));
      if (b.operationName) lines.push(`  operation: ${b.operationName}`);
    }
    part(`Body (${b.mode})`, lines);
  }
  if (r.auth && r.auth.type && r.auth.type !== "none") {
    const { type, ...rest } = r.auth;
    part(`Auth (${type})`, Object.entries(rest).filter(([, v]) => v !== undefined && v !== "").sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => `  ${k}: ${show(v)}`));
  }
  if (r.pre?.trim()) part("Before script", indent(r.pre));
  if (r.post?.trim()) part("After script", indent(r.post));
  part("Settings", Object.entries(rest(r)).filter(([, v]) => v !== undefined).flatMap(([k, v]) => {
    if (typeof v !== "object" || v === null) return [`  ${k}: ${show(v)}`];
    return [`  ${k}:`, ...indent(JSON.stringify(v, null, 2)).map((l) => "  " + l)];
  }));
  part("Examples", (r.examples ?? []).map((e) => `  ${e.name} — ${e.status}`));
  return out.join("\n");
}

/** was (left) against now (right), line by line: the two columns, like Compare with…'s. */
function VersionDiff({ was, now, wasLabel, nowLabel }: { was: string; now: string; wasLabel: string; nowLabel: string }) {
  const rows = useMemo(() => sideBySide(was, now), [was, now]);
  return (
    <div className="bq-cmp-cols mono bq-version-cols">
      <div className="split bq-cmp-head"><div className="half"><span /><b className="c">{wasLabel}</b></div><div className="half"><span /><b className="c">{nowLabel}</b></div></div>
      {rows.slice(0, MAX_ROWS).map((r, i) => r.kind === "skip"
        ? <div key={i} className="hunk">⋯ {r.skip} same line{r.skip === 1 ? "" : "s"}</div>
        : (
          <div key={i} className={"split bq-cmp-row " + r.kind}>
            <div className={"half" + (!r.l ? " none" : r.kind === "same" ? "" : " del")}><span className="n">{r.l?.n}</span><span className="c">{r.l?.text}</span></div>
            <div className={"half" + (!r.r ? " none" : r.kind === "same" ? "" : " add")}><span className="n">{r.r?.n}</span><span className="c">{r.r?.text}</span></div>
          </div>
        ))}
      {rows.length > MAX_ROWS && <div className="hint">… {rows.length - MAX_ROWS} more rows not shown</div>}
    </div>
  );
}

export function VersionsDialog({ item, onClose }: { item: BeeItem; onClose(): void }) {
  const [list, setList] = useState<BeeVersion[]>();
  const [pick, setPick] = useState<string>();
  const [against, setAgainst] = useState<"now" | "before">("now");
  const held = useBee((b) => !!b.held[item.id]);
  useEffect(() => {
    let live = true;
    api.beeVersions(item.id)
      .then((l) => { if (live) setList(l); })
      .catch((e: unknown) => { if (live) { setList([]); useApp.getState().fail(e); } });
    return () => { live = false; };
  }, [item.id]);
  const now = reqOf(item);
  const at = list ? Math.max(0, list.findIndex((v) => v.id === pick)) : -1;
  const sel = list?.[at], older = list?.[at + 1];
  const selReq = sel && reqOf({ ...item, data: sel.data });
  const vs = against === "before" && older ? older : undefined;
  const restore = async (v: BeeVersion) => {
    if (held && !(await useApp.getState().confirm({ title: "Restore this version?", body: "The changes not saved yet are dropped.", ok: "Restore", cancel: "Keep editing", danger: true }))) return;
    if (await useBee.getState().restoreVersion(item.id, v.id)) {
      useApp.getState().notify(`Restored the version from ${new Date(v.at).toLocaleString()}`);
      onClose();
    }
  };
  return (
    <Dialog plain className="bq-versions-dlg" title={`Versions of “${item.name}”`} onClose={onClose} onSubmit={onClose} foot={<button type="submit" className="btn">Close</button>}>
      <div className="hint">Each save that changes what it sends is kept, with who saved it — you, an AI, or a restore. The newest 50.</div>
      {!list ? <div className="bq-none"><span className="spinner xs" /> Loading…</div>
        : !list.length || !sel || !selReq ? <div className="bq-none">No versions yet — they start with its next saved change.</div>
        : (
          <div className="bq-versions-body">
            <ul className="bq-versions" role="listbox" aria-label="Versions">
              {list.map((v) => {
                const r = reqOf({ ...item, data: v.data });
                const diff = changed(r, now);
                return (
                  <li key={v.id} role="option" aria-selected={v === sel} className={"bq-version" + (v === sel ? " on" : "")} onClick={() => setPick(v.id)}>
                    <div className="bq-version-h">
                      <span className={"chip sm" + (v.source === "ai" ? " brand" : "")}>{SOURCE[v.source] ?? v.source}</span>
                      <span title={new Date(v.at).toLocaleString()}>{timeAgo(v.at)}</span>
                    </div>
                    <div className="mono ellipsis bq-version-req" title={r.url}><b>{r.method}</b> {r.url}</div>
                    <div className="faint bq-version-diff">{diff.length ? `Differs from now: ${diff.join(", ")}` : "Same as now"}</div>
                  </li>
                );
              })}
            </ul>
            <div className="bq-version-view">
              <div className="bq-body-bar bq-version-bar">
                <span className="faint">Against</span>
                <div className="seg sm" role="group" aria-label="Compare with">
                  <button type="button" className={against === "now" ? "on" : ""} onClick={() => setAgainst("now")} title="The request as it is now (its changes not saved yet too)">Now</button>
                  <button type="button" className={against === "before" ? "on" : ""} disabled={!older} onClick={() => setAgainst("before")}
                    title={older ? "The version saved before it: what this save changed" : "The oldest version kept: none before it"}>The one before</button>
                </div>
                <span className="spacer" />
                <button type="button" className="btn ghost xs" disabled={!changed(selReq, now).length}
                  title={changed(selReq, now).length ? "Make this the request's content again (kept as a new version)" : "The request is like this now"}
                  onClick={() => void restore(sel)}><Icon name="history" size={11} />Restore</button>
              </div>
              {vs
                ? <VersionDiff was={asText(reqOf({ ...item, data: vs.data }))} now={asText(selReq)} wasLabel={`Before · ${new Date(vs.at).toLocaleString()}`} nowLabel={`This version · ${new Date(sel.at).toLocaleString()}`} />
                : <VersionDiff was={asText(selReq)} now={asText(now)} wasLabel={`This version · ${new Date(sel.at).toLocaleString()}`} nowLabel={held ? "Now (not saved yet)" : "Now"} />}
            </div>
          </div>
        )}
    </Dialog>
  );
}
