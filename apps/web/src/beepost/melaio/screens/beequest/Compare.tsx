// Beequest › a response against another (US-P20.4.4): one of its request's examples, a History entry, or the send
// before — side by side, JSON by structure (key order doesn't count), the fields to ignore left out. And Save as example.
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../components/Icon";
import type { BeeItem, BeeResponse } from "../../lib/types";
import { askText, openMenu, type MenuEntry } from "../../lib/menu";
import { timeAgo } from "../../lib/util";
import { api } from "../../lib/ipc";
import { addExample, compareResponses, describe, exampleRes, ignoreList, sideBySide, toExample } from "../../lib/beequest/compare";
import { reqOf } from "../../lib/beequest/model";
import { useApp } from "../../store/app";
import { useBee } from "../../store/beequest";

/** What a response is compared with: its label, the response, and the example it is (to delete it). */
export interface CompareWith { label: string; res: BeeResponse; example?: string }

// Past this many rows the two columns stop (the differences above still list them).
const MAX_ROWS = 3000;

// A saved request, or a draft tab (US-P35.1.3): the fields to ignore are kept on either.
const fresh = (id: string) => useBee.getState().itemOf(id);

/** Save as example: the response kept in the request, under a name asked for at x, y. */
export async function saveExample(item: BeeItem, res: BeeResponse, x: number, y: number) {
  const name = await askText(x, y, "Example name", "ok", `${res.status}${res.statusText ? " " + res.statusText : ""}`);
  if (!name?.trim()) return;
  try {
    const r = reqOf(fresh(item.id) ?? item);
    useBee.getState().patch(item.id, { data: { ...r, examples: addExample(r.examples, toExample(res, name)) } });
    useApp.getState().notify(`Saved as example “${name.trim()}”`);
  } catch (e) { useApp.getState().fail(e); }
}

/** Compare with…: a menu of the request's examples, the send before (this session) and its History entries. */
export async function compareMenu(item: BeeItem, x: number, y: number, pick: (w: CompareWith) => void) {
  const r = reqOf(fresh(item.id) ?? item), prev = useBee.getState().prev[item.id]?.res;
  let hist = useBee.getState().history;
  try { hist = await api.beeHistory(0); useBee.setState({ history: hist }); } catch { /* the list as it was */ }
  const mine = hist.filter((h) => h.req.itemId === item.id).slice(0, 15);
  const status = (res: BeeResponse) => (res.error && !res.status ? "no answer" : String(res.status));
  const entries: MenuEntry[] = [
    ...(r.examples ?? []).map((e) => ({ label: `Example · ${e.name}`, icon: "pin", note: String(e.status), run: () => pick({ label: `Example “${e.name}”`, res: exampleRes(e), example: e.id }) })),
    ...(prev ? [{ label: "The send before", icon: "refresh", note: status(prev), run: () => pick({ label: "The send before", res: prev }) }] : []),
    ...(mine.length ? ["-" as const, ...mine.map((h) => ({ label: `History · ${new Date(h.at).toLocaleTimeString()}`, icon: "history", note: `${status(h.res)} · ${timeAgo(h.at)}`, run: () => pick({ label: `History, ${new Date(h.at).toLocaleString()}`, res: h.res }) }))] : []),
  ];
  openMenu(x, y, entries.length ? entries : [{ label: "Nothing to compare with yet — Save as example, or send it again", disabled: true, run() {} }]);
}

/** was (left) against now (right): status, the differences by path (JSON), the two columns; the fields to ignore, kept in item. */
export function CompareView({ was, now, item, onClose }: { was: CompareWith; now: BeeResponse; item?: BeeItem; onClose(): void }) {
  const saved = useBee((b) => (item ? reqOf(b.items.find((i) => i.id === item.id) ?? item).compareIgnore : undefined));
  const [ignoreText, setIgnoreText] = useState((saved ?? []).join(", "));
  useEffect(() => setIgnoreText((saved ?? []).join(", ")), [saved]);
  const [local, setLocal] = useState<string[]>([]); // no saved request to keep them in (a History entry's)
  const ignore = useMemo(() => (item ? saved ?? [] : local), [item, saved, local]);
  const [withHeaders, setWithHeaders] = useState(false);
  const c = useMemo(() => compareResponses(was.res, now, ignore, withHeaders), [was.res, now, ignore, withHeaders]);
  const rows = useMemo(() => sideBySide(c.left, c.right), [c.left, c.right]);
  const keep = () => {
    const l = ignoreList(ignoreText), it = item && fresh(item.id);
    if (!it) setLocal(l);
    else if (l.join("\n") !== ignore.join("\n")) useBee.getState().patch(it.id, { data: { ...reqOf(it), compareIgnore: l.length ? l : undefined } });
  };
  const delExample = () => {
    const it = item && fresh(item.id);
    if (!it || !was.example) return;
    const r = reqOf(it);
    useBee.getState().patch(it.id, { data: { ...r, examples: (r.examples ?? []).filter((e) => e.id !== was.example) } });
    useApp.getState().notify(`Deleted ${was.label}`);
    onClose();
  };
  const n = c.diffs.length + c.headers.length + (c.status ? 1 : 0);
  return (
    <div className="bq-cmp">
      <div className="bq-body-bar bq-cmp-bar">
        <span className={"chip sm" + (c.same ? " ok" : " warn")}>{c.same ? "Same" : c.json || c.status || c.headers.length ? `${n}${n >= 500 ? "+" : ""} difference${n === 1 ? "" : "s"}` : "Different"}</span>
        <label className="bq-cmp-ign" title={"Fields not compared: a name (id) at any depth, or a path ($.meta.requestId, items[*].createdAt). Kept with the request; an Assert step's \"matches example\" uses them too."}>
          Ignore <input className="input sm mono" aria-label="Fields to ignore" value={ignoreText} placeholder="id, timestamp" spellCheck={false}
            onChange={(e) => setIgnoreText(e.target.value)} onBlur={keep} onKeyDown={(e) => { if (e.key === "Enter") keep(); }} />
        </label>
        <label className="bq-check"><input type="checkbox" checked={withHeaders} onChange={(e) => setWithHeaders(e.target.checked)} />Headers</label>
        <span className="spacer" />
        {was.example && item && <button type="button" className="btn ghost xs" title="Delete this example from the request" onClick={delExample}><Icon name="trash" size={11} />Delete example</button>}
        <button type="button" className="btn ghost xs icon" title="Close the comparison" aria-label="Close the comparison" onClick={onClose}><Icon name="x" size={11} /></button>
      </div>
      {(c.status || c.diffs.length > 0 || c.headers.length > 0) && (
        <ul className="bq-cmp-list mono">
          {c.status && <li className="changed">status: {c.status.was} → {c.status.now}</li>}
          {c.diffs.slice(0, 50).map((d, i) => <li key={i} className={d.kind}>{describe(d)}</li>)}
          {c.headers.slice(0, 20).map((d, i) => <li key={"h" + i} className={d.kind}>header {describe(d).replace(/^\$\.?/, "")}</li>)}
          {c.diffs.length > 50 && <li className="faint">… and {c.diffs.length - 50} more</li>}
        </ul>
      )}
      {!c.json && !was.res.base64 && !now.base64 && <div className="hint bq-cmp-note">Not JSON on both sides — compared line by line.</div>}
      <div className="bq-cmp-cols mono">
        <div className="split bq-cmp-head"><div className="half"><span /><b className="c">{was.label}</b></div><div className="half"><span /><b className="c">This response</b></div></div>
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
    </div>
  );
}
