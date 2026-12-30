// Beequest › a flow: requests chained on a canvas. Drag a step to move it,
// drag from its ● to another step to chain them; each step runs after the
// steps with arrows into it and hands its result on (steps.<name>, bee.input).
// Script steps transform in between; "Run only if" skips a step. Clicking a
// step opens its settings (a dialog); the panel below lists the last run and
// shows one step's result — the running one, or the one picked there.
import { Fragment, useEffect, useRef, useState } from "react";
import { secretStore } from "../../lib/secretStore";
import { modGlyph, useShown } from "../../lib/hotkeys";
import { Icon } from "../../components/Icon";
import { openMenu } from "../../lib/menu";
import { dragX } from "../../lib/resize";
import { api } from "../../lib/ipc";
import type { BeeItem } from "../../lib/types";
import { envOf, fill, flowOf, fmtMs, reqOf, stepName, stepOf, uniqueStep, type AssertCheck, type BranchCase, type CryptoOp, type EnvProfile, type ExtractRule, type FlowData, type FlowEdge, type FlowNode, type NodeType, type RetryCfg, type WhenCfg } from "../../lib/beequest/model";
import { flowOrder, skipWait, wouldLoop, type StepRun } from "../../lib/beequest/run";
import { quickFix, scriptOf } from "../../lib/beequest/fixes";
import { useApp } from "../../store/app";
import { scopeNow, useBee, type PastRun } from "../../store/beequest";
import { useFiles } from "../../store/files";
import { parseOtpauth, totp } from "../../lib/beequest/totp";
import { ASSERT_OPS } from "../../lib/beequest/checks";
import { CRYPTO_OPS, runCrypto } from "../../lib/beequest/crypto";
import { DeleteButton, Dialog } from "../ssh/parts";
import { SecretField } from "../../components/SecretField";
import { CodeBox } from "./CodeBox";
import { DataRows, DataRunDialog } from "./DataRun";
import { SaveSettings } from "./SaveStep";
import { ItemPicker, MethodBadge, NameField, OutputView, PickField, ResponseView, ScriptRef, StateDot, Tip, VarInput, WhenRunBox, copy } from "./parts";
import { VIEWERS, viewerFor } from "./viewers";
import { SearchSelect } from "./Profiles";
import { Md, Seg } from "../../components/ui";
import { Select } from "../../components/Select";

const W = 210, H = 70;
const DW = 260; // the Data node of a run with data
const snap = (v: number) => Math.max(0, Math.round(v / 10) * 10);
const curve = (x1: number, y1: number, x2: number, y2: number) => { const dx = Math.max(40, Math.abs(x2 - x1) / 2); return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`; };
const newId = () => crypto.randomUUID().slice(0, 8);
const SCRIPT_START = "// bee.input: what the step before gave — a response's JSON body, or a script's output.\n// What you return is this step's output (bee.input of the next, steps.<name>.output).\nreturn bee.input;";
const openItem = (id?: string) => { if (id) useApp.getState().go({ kind: "beepost", item: id }); };
// Debug mode (every flow): what each step left, faint under it.
const DEBUG_KEY = "melaio:beepost-debug";
// The bottom panel's height, dragged by its edge (every flow); unset = the default share.
const PANEL_KEY = "melaio:beepost-panel-h";

/** Steps between requests, in the Add step menu. A new kind: an entry here, its NodeType (model.ts) and how it runs (run.ts). */
const STEP_KINDS: { type: Exclude<NodeType, "request">; label: string; hint: string; base: string; init: () => Partial<FlowNode> }[] = [
  { type: "script", label: "Transform", hint: "a script: reshape, test, set variables", base: "transform", init: () => ({ script: SCRIPT_START }) },
  { type: "extract", label: "Set variables", hint: "keep values from the response as {{variables}} — by a path, no script", base: "vars", init: () => ({ rules: [{ id: newId(), name: "", from: "body" }] }) },
  { type: "assert", label: "Assert", hint: "check the response — status, fields, time, a JSON Schema — no script", base: "check", init: () => ({ checks: [{ id: newId(), target: "status", op: "eq", value: "200" }] }) },
  { type: "branch", label: "Branch", hint: "go one way or another, by the response", base: "branch", init: () => ({ cases: [{ id: newId(), label: "ok", when: "last.status < 400" }] }) },
  { type: "flow", label: "Flow", hint: "run another saved flow here, step by step", base: "flow", init: () => ({}) },
  { type: "loop", label: "Loop", hint: "run a flow or request for each item of a list — or again while a condition holds (pages, polling)", base: "loop", init: () => ({ loopMode: "each" }) },
  { type: "alert", label: "Visualize", hint: "show what came in right on the canvas — JSON, a table, your text", base: "view", init: () => ({}) },
  { type: "save", label: "Save to file", hint: "write what came in to a CSV, JSON or Excel file", base: "save", init: () => ({ fileFormat: "csv" }) },
  { type: "popup", label: "Alert", hint: "a pop-up with your text (and maybe block the run)", base: "alert", init: () => ({}) },
  { type: "totp", label: "TOTP", hint: "a 2FA code like an authenticator app's → {{otp}}", base: "otp", init: () => ({ secret: "{{totpSecret}}", saveAs: "otp" }) },
  { type: "crypto", label: "Crypto / JWT", hint: "an HMAC signature, a hash, Base64, a JWT signed or read → {{variable}}", base: "crypto", init: () => ({ cryptoOp: "hmac", algorithm: "SHA-256" }) },
  { type: "delay", label: "Wait", hint: "a pause before the next step", base: "wait", init: () => ({ ms: 1000 }) },
];
const ICON: Record<NodeType, string> = { request: "nodeRequest", script: "nodeTransform", branch: "nodeBranch", delay: "nodeWait", flow: "route", alert: "nodeViz", popup: "alert", totp: "nodeOtp", save: "download", loop: "refresh", extract: "tag", assert: "checkCircle", crypto: "key" };
// A branch step: one way out per case, plus "otherwise", stacked on its right edge.
const PORT_TOP = 30, PORT_GAP = 20;
const waysOf = (n: FlowNode) => [...(n.cases ?? []).map((c, i) => ({ id: c.id, label: c.label || `way ${i + 1}` })), { id: "else", label: "otherwise" }];
// A flow step: a bigger step, with the flow it runs drawn inside.
const BOX_W = 300, BOX_H = 120;
const boxed = (n: FlowNode) => n.type === "flow";
// A Visualize step: bigger too, what came in drawn inside it.
const VIEW_W = 320, VIEW_H = 150;
const wOf = (n: FlowNode) => (boxed(n) ? n.w ?? BOX_W : n.type === "alert" ? VIEW_W : W);
const hOf = (n: FlowNode) => (n.type === "branch" ? Math.max(H, PORT_TOP + PORT_GAP * waysOf(n).length + 6) : boxed(n) ? n.h ?? H + BOX_H : n.type === "alert" ? H + VIEW_H : H);
const portY = (n: FlowNode, port?: string) => {
  if (n.type !== "branch") return hOf(n) / 2;
  const i = waysOf(n).findIndex((w) => w.id === (port ?? "else"));
  return PORT_TOP + PORT_GAP * Math.max(0, i) + PORT_GAP / 2;
};
/** An arrow from a to b: side to side when b is to the right (a branch's ways always leave from their ports); when b is
 *  clear below or above a otherwise, from a's bottom to b's top (or the other way) — not back across the steps. */
type EdgeGeo = { d: string; /** its end */ x: number; y: number; /** the way it goes in there */ ux: number; uy: number };
function edgeGeo(a: FlowNode, b: FlowNode, port?: string): EdgeGeo {
  const ax = a.x + wOf(a), ay = a.y + portY(a, port);
  const below = b.y >= a.y + hOf(a) + 10, above = b.y + hOf(b) + 10 <= a.y;
  if (b.x >= ax + 20 || a.type === "branch" || (!below && !above)) {
    const by = b.y + hOf(b) / 2;
    return { d: curve(ax, ay, b.x, by), x: b.x, y: by, ux: 1, uy: 0 };
  }
  const x1 = a.x + wOf(a) / 2, y1 = below ? a.y + hOf(a) : a.y;
  const x2 = b.x + wOf(b) / 2, y2 = below ? b.y : b.y + hOf(b);
  const dy = Math.max(30, Math.abs(y2 - y1) / 2) * (below ? 1 : -1);
  return { d: `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`, x: x2, y: y2, ux: 0, uy: below ? 1 : -1 };
}
/** An arrow's head: a small triangle at its end, pointing the way it goes in — drawn, not an SVG marker, so it takes the line's colour. */
function headPath(g: EdgeGeo): string {
  const L = 9, S = 4.5, bx = g.x - g.ux * L, by = g.y - g.uy * L;
  return `M${g.x},${g.y} L${bx - g.uy * S},${by + g.ux * S} L${bx + g.uy * S},${by - g.ux * S} z`;
}
const ek = (e: FlowEdge) => e.from + ">" + e.to + (e.port ? "#" + e.port : "");
// Zoom: how far the canvas can go out and in; a step of the − / + buttons and keys.
const ZOOM_MIN = 0.2, ZOOM_MAX = 2, ZOOM_STEP = 1.2;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
const kindOf = (t: NodeType) => STEP_KINDS.find((k) => k.type === t);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** A Save step's file to open in Files: what the last run wrote, else its path (none with {{variables}} in it); Excel's isn't text. */
const saveFile = (n: FlowNode, st?: StepRun) => st?.saved?.path ?? (n.file?.trim() && !n.file.includes("{{") ? n.file.trim() : undefined);

export function FlowPage({ item }: { item: BeeItem }) {
  const f = flowOf(item);
  const liveRuns = useBee((b) => b.flowRuns[item.id]);
  // A run with data: a row picked in its Data node shows that row's run on the canvas.
  const dataRun = useBee((b) => b.dataRuns[item.id]);
  const [dataRow, setDataRow] = useState<number>();
  // A recent run picked in the panel: its steps on the canvas and in Last run.
  const hist = useBee((b) => b.flowHist[item.id]);
  const [past, setPast] = useState<string>();
  const pastRun = past ? hist?.find((h) => h.id === past) : undefined;
  const runs = pastRun?.steps ?? (dataRow !== undefined ? dataRun?.rows[dataRow]?.steps : undefined) ?? liveRuns;
  // With a Data node, Run runs its rows again; × on the node puts them away (Run is the flow alone again).
  const rerun = dataRun?.data && dataRun.opts ? { data: dataRun.data, opts: dataRun.opts } : undefined;
  const runIt = () => { const B = useBee.getState(); if (rerun) void B.runData(item.id, rerun.data, rerun.opts); else void B.runFlow(item.id); };
  const running = useBee((b) => !!b.running[item.id]);
  const paused = useBee((b) => !!b.paused[item.id]);
  const items = useBee((b) => b.items);
  const requests = items.filter((i) => i.kind === "request");
  const otherFlows = items.filter((i) => i.kind === "flow" && i.id !== item.id);
  const envId = useBee((b) => b.envId);
  const envItem = items.find((i) => i.id === envId && i.kind === "env");
  const profiles = envItem ? envOf(envItem).profiles ?? [] : [];
  const inUse = useBee((b) => (b.envId ? b.profileOf[b.envId] : undefined));
  const profName = (id?: string) => profiles.find((p) => p.id === id)?.name;
  // A new profile for the flow: every step follows it (their own picks go, with an Undo).
  const setFlowProfile = (profile?: string) => {
    const c = cur();
    const pinned = c.nodes.filter((n) => n.profile).map((n) => ({ id: n.id, profile: n.profile }));
    save({ profile, nodes: c.nodes.map((n) => (n.profile ? { ...n, profile: undefined } : n)) });
    if (!pinned.length) return;
    const undo = () => { const d = cur(); save({ nodes: d.nodes.map((n) => { const p = pinned.find((x) => x.id === n.id); return p ? { ...n, profile: p.profile } : n; }) }); };
    useApp.getState().notify(`${pinned.length} step${pinned.length === 1 ? " now uses" : "s now use"} the flow's profile (${profName(profile) ?? "the one in use"})`, [{ label: "Undo", run: undo }]);
  };
  const [sel, setSel] = useState<string>();
  const [selEdge, setSelEdge] = useState<string>();
  const [view, setView] = useState<string>(); // the step whose result the panel shows (picked in Last run); unset = follow the run
  const [edit, setEdit] = useState<string>(); // the step whose settings are open (a dialog)
  const [panel, setPanel] = useState(true); // the bottom panel (open to start with): the last run, how a flow runs
  const [panelH, setPanelH] = useState<number | undefined>(() => { try { const v = Number(localStorage.getItem(PANEL_KEY)); return v > 0 ? v : undefined; } catch { return undefined; } });
  const mainRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Drag the edge above the panel: up makes it taller; the canvas keeps at least 160px.
  const resizePanel = (e: React.PointerEvent) => {
    const h0 = panelRef.current?.offsetHeight ?? 0, max = Math.max(120, (mainRef.current?.clientHeight ?? 0) - 182);
    let h = h0;
    dragX(e, (dy) => { h = Math.max(120, Math.min(max, h0 - dy)); setPanelH(h); }, () => { try { localStorage.setItem(PANEL_KEY, String(Math.round(h))); } catch { /* private mode */ } }, "y");
  };
  const resetPanelH = () => { setPanelH(undefined); try { localStorage.removeItem(PANEL_KEY); } catch { /* private mode */ } };
  const [debug, setDebugState] = useState(() => { try { return localStorage.getItem(DEBUG_KEY) === "1"; } catch { return false; } });
  const setDebug = (v: boolean) => { setDebugState(v); try { localStorage.setItem(DEBUG_KEY, v ? "1" : "0"); } catch { /* private mode */ } };
  useEffect(() => { if (running) { setPanel(true); setView(undefined); setDataRow(undefined); setPast(undefined); } }, [running]); // a run opens it and follows its steps
  const [pan, setPanState] = useState({ x: 30, y: 30 });
  const panRef = useRef(pan);
  const setPan = (p: { x: number; y: number }) => { panRef.current = p; setPanState(p); };
  const [zoom, setZoomState] = useState(1);
  const zoomRef = useRef(zoom);
  const setZoom = (z: number) => { zoomRef.current = z; setZoomState(z); };
  const [live, setLive] = useState<{ id: string; x: number; y: number }>();
  const [dataLive, setDataLive] = useState<{ x: number; y: number }>(); // the Data node being dragged
  const [link, setLink] = useState<{ from: string; port?: string; x: number; y: number }>();
  const box = useRef<HTMLDivElement>(null);
  const cur = () => flowOf(useBee.getState().items.find((i) => i.id === item.id));
  const save = (p: Partial<FlowData>) => useBee.getState().patch(item.id, { data: { ...cur(), ...p } });
  // "Used by" on a request: the step that sends it, selected (its result in the panel) and in the middle of the canvas.
  const jump = useBee((b) => (b.focusStep?.flow === item.id ? b.focusStep : undefined));
  useEffect(() => {
    if (!jump) return;
    useBee.setState({ focusStep: undefined });
    const n = cur().nodes.find((x) => x.id === jump.step);
    if (!n) return;
    setSel(n.id); setSelEdge(undefined); setView(n.id); setPast(undefined); setDataRow(undefined); setPanel(true);
    const r = box.current?.getBoundingClientRect(), z = zoomRef.current;
    if (r) setPan({ x: r.width / 2 - (n.x + wOf(n) / 2) * z, y: r.height / 2 - (n.y + hOf(n) / 2) * z });
  }, [jump]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - panRef.current.x) / zoomRef.current, y: (e.clientY - r.top - panRef.current.y) / zoomRef.current }; };
  /** Zoom to z, keeping the point c (canvas pixels; the middle by default) where it is. */
  const zoomTo = (z: number, c?: { x: number; y: number }) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const z0 = zoomRef.current, z1 = clampZoom(z), p = panRef.current;
    const cx = c?.x ?? r.width / 2, cy = c?.y ?? r.height / 2;
    setZoom(z1); setPan({ x: cx - ((cx - p.x) * z1) / z0, y: cy - ((cy - p.y) * z1) / z0 });
  };
  /** The whole flow in view: zoomed out (never in past 100%) and centred. */
  const fitAll = () => {
    const r = box.current?.getBoundingClientRect(), ns = cur().nodes;
    if (!r) return;
    if (!ns.length) { setZoom(1); setPan({ x: 30, y: 30 }); return; }
    const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y));
    const x1 = Math.max(...ns.map((n) => n.x + wOf(n))), y1 = Math.max(...ns.map((n) => n.y + hOf(n)));
    const M = 40, z = clampZoom(Math.min(1, (r.width - 2 * M) / Math.max(1, x1 - x0), (r.height - 2 * M) / Math.max(1, y1 - y0)));
    setZoom(z); setPan({ x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z });
  };
  // First load: at 100%, the steps in the middle (from their top-left when they don't fit). A "Used by" jump centres its step instead.
  useEffect(() => {
    const r = box.current?.getBoundingClientRect(), ns = cur().nodes;
    if (!r || !ns.length || jump) return;
    const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y));
    const x1 = Math.max(...ns.map((n) => n.x + wOf(n))), y1 = Math.max(...ns.map((n) => n.y + hOf(n)));
    const M = 40, mid = (size: number, room: number) => (size <= room - 2 * M ? (room - size) / 2 : M);
    setPan({ x: mid(x1 - x0, r.width) - x0, y: mid(y1 - y0, r.height) - y0 });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The wheel: ⌘/Ctrl (or a pinch) zooms where the pointer is, else it moves the canvas. Not React's onWheel — that one can't preventDefault.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const k = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * k, dy = e.deltaY * k;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        zoomTo(zoomRef.current * Math.exp(-Math.max(-50, Math.min(50, dy)) * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top });
        return;
      }
      if ((e.target as HTMLElement).closest(".bq-viewbox, .bq-datanode")) return; // a Visualize step, the Data node scroll their own content
      e.preventDefault();
      const p = panRef.current;
      setPan({ x: p.x - dx, y: p.y - dy });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const drag = (mv: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
    const u = (e: PointerEvent) => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", u); up(e); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", u);
  };
  const [sizing, setSizing] = useState<{ id: string; w: number; h: number }>(); // a flow step being resized
  const pos = (id: string) => {
    const n = f.nodes.find((x) => x.id === id);
    if (!n) return n;
    const m = live?.id === id ? { ...n, x: live.x, y: live.y } : n;
    return sizing?.id === id ? { ...m, w: sizing.w, h: sizing.h } : m;
  };
  /** A flow step's corner, dragged: its size, kept with the step. */
  const resize = (n: FlowNode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const sx = e.clientX, sy = e.clientY, w0 = wOf(n), h0 = hOf(n);
    let to: { w: number; h: number } | undefined;
    drag((ev) => {
      to = { w: Math.max(W, snap(w0 + (ev.clientX - sx) / zoomRef.current)), h: Math.max(H + 60, snap(h0 + (ev.clientY - sy) / zoomRef.current)) };
      setSizing({ id: n.id, ...to });
    }, () => { setSizing(undefined); const t = to; if (t) save({ nodes: cur().nodes.map((x) => (x.id === n.id ? { ...x, ...t } : x)) }); });
  };
  // ⚡ opened: what a step runs, drawn near it — dragged by its body (moved) or a flow's corner (resized); kept on the step.
  type WhenAt = NonNullable<FlowNode["whenAt"]>;
  const [ghost, setGhost] = useState<{ id: string } & WhenAt>();
  const ghostAt = (n: FlowNode, isFlow: boolean) => {
    const g = ghost?.id === n.id ? ghost : n.whenAt;
    const w = isFlow ? g?.w ?? BOX_W : W, h = isFlow ? g?.h ?? H + BOX_H - 20 : H;
    return { x: g ? g.x : (wOf(n) - w) / 2, y: g ? g.y : -h - 56, w, h };
  };
  const dragGhost = (n: FlowNode, isFlow: boolean, size: boolean) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (size) e.preventDefault();
    const g0 = ghostAt(n, isFlow), sx = e.clientX, sy = e.clientY, r10 = (v: number) => Math.round(v / 10) * 10;
    let to: WhenAt | undefined;
    drag((ev) => {
      const dx = (ev.clientX - sx) / zoomRef.current, dy = (ev.clientY - sy) / zoomRef.current;
      if (!to && Math.abs(dx) + Math.abs(dy) < 4) return;
      to = size ? { x: g0.x, y: g0.y, w: Math.max(W, r10(g0.w + dx)), h: Math.max(H + 60, r10(g0.h + dy)) }
        : { x: r10(g0.x + dx), y: r10(g0.y + dy), ...(isFlow ? { w: g0.w, h: g0.h } : {}) };
      setGhost({ id: n.id, ...to });
    }, () => { setGhost(undefined); const t = to; if (t) save({ nodes: cur().nodes.map((x) => (x.id === n.id ? { ...x, whenAt: t } : x)) }); });
  };

  const grab = (n: FlowNode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    box.current?.focus();
    setSel(n.id); setSelEdge(undefined);
    const sx = e.clientX, sy = e.clientY;
    let to: { x: number; y: number } | undefined;
    drag((ev) => {
      const dx = (ev.clientX - sx) / zoomRef.current, dy = (ev.clientY - sy) / zoomRef.current;
      if (!to && Math.abs(dx) + Math.abs(dy) < 4) return;
      to = { x: snap(n.x + dx), y: snap(n.y + dy) };
      setLive({ id: n.id, ...to });
    }, () => {
      setLive(undefined);
      const p = to;
      if (p) save({ nodes: cur().nodes.map((x) => (x.id === n.id ? { ...x, ...p } : x)) });
      else setView(n.id); // a click (no drag) selects it, and shows its result in the panel; a double-click opens its settings
    });
  };
  const connect = (from: string, to: string, port?: string) => {
    const { edges } = cur();
    if (from === to || edges.some((x) => x.from === from && x.to === to && (x.port ?? "") === (port ?? ""))) return;
    if (wouldLoop(edges, from, to)) { useApp.getState().notify("That arrow would make a loop — a flow runs each step once."); return; }
    save({ edges: [...edges, port ? { from, to, port } : { from, to }] });
  };
  const pull = (n: FlowNode, port?: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    setLink({ from: n.id, port, ...at(e) });
    drag((ev) => setLink({ from: n.id, port, ...at(ev) }), (ev) => {
      setLink(undefined);
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-step]");
      if (el?.dataset.step) connect(n.id, el.dataset.step, port);
    });
  };
  const panStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    box.current?.focus();
    setSel(undefined); setSelEdge(undefined);
    const sx = e.clientX, sy = e.clientY, p0 = panRef.current;
    drag((ev) => setPan({ x: p0.x + ev.clientX - sx, y: p0.y + ev.clientY - sy }), () => undefined);
  };
  const updateNode = (id: string, p: Partial<FlowNode>) => {
    const c = cur();
    let edges = c.edges;
    // A way removed from a branch takes its arrows with it.
    if (p.cases) { const ways = new Set([...p.cases.map((x) => x.id), "else"]); edges = edges.filter((e) => e.from !== id || ways.has(e.port ?? "else")); }
    save({ nodes: c.nodes.map((x) => (x.id === id ? { ...x, ...p } : x)), edges });
  };
  const removeNode = (id: string) => { const c = cur(); save({ nodes: c.nodes.filter((x) => x.id !== id), edges: c.edges.filter((x) => x.from !== id && x.to !== id) }); setSel(undefined); };
  const removeEdge = (k: string) => { save({ edges: cur().edges.filter((x) => ek(x) !== k) }); setSelEdge(undefined); };
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.key;
      const z = k === "+" || k === "=" ? () => zoomTo(zoomRef.current * ZOOM_STEP) : k === "-" ? () => zoomTo(zoomRef.current / ZOOM_STEP) : k === "0" ? () => zoomTo(1) : k === "f" || k === "F" ? fitAll : undefined;
      if (z) { e.preventDefault(); z(); return; }
    }
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    e.preventDefault();
    if (selEdge) removeEdge(selEdge); else if (sel) removeNode(sel);
  };
  const addNode = (type: NodeType, ref?: BeeItem) => {
    const { nodes, edges } = cur();
    const after = nodes.find((n) => n.id === sel) ?? (nodes.length ? nodes.reduce((a, n) => (n.x > a.x ? n : a)) : undefined);
    const x = after ? snap(after.x + wOf(after) + 70) : 40;
    const y = after ? snap(after.y + (nodes.some((m) => m.x === x && m.y === after.y) ? H + 40 : 0)) : 60;
    const n: FlowNode = {
      id: newId(), type, x, y,
      name: uniqueStep(type === "request" || type === "flow" ? ref?.name ?? type : kindOf(type)?.base ?? type, nodes),
      ...(type === "request" ? { ref: ref?.id } : type === "flow" ? { flowRef: ref?.id } : kindOf(type)?.init()),
    };
    save({ nodes: [...nodes, n], edges: after ? [...edges, { from: after.id, to: n.id }] : edges });
    setSel(n.id); setSelEdge(undefined); setEdit(n.id); // a new step opens its settings
  };
  // Request step: a searchable picker (there may be many).
  const [picking, setPicking] = useState<"request" | "flow">();
  const pickRequest = () => { if (requests.length) setPicking("request"); else useApp.getState().notify("No saved requests yet — make one first"); };
  const pickFlow = () => { if (otherFlows.length) setPicking("flow"); else useApp.getState().notify("No other flow yet — make one first"); };
  const [exporting, setExporting] = useState(false);
  const [withData, setWithData] = useState(false);
  const [whenPeek, setWhenPeek] = useState<Record<string, boolean>>({}); // ⚡ clicked: what the step runs, drawn above it
  const peeking = (id: string) => !!whenPeek[id];
  // A Visualize step on the canvas, opened big (the dialog an Alert pops up in).
  const openView = (n: FlowNode, st: StepRun) => {
    const t = viewText(n, st);
    useBee.setState((s) => ({
      alerts: [...s.alerts, { flow: item.name, step: n.name, message: "", data: st.output, pause: false, viewer: n.viewer === "custom" ? "text" : n.viewer, text: typeof t === "object" ? t.text : undefined, markdown: typeof t === "object" && t.markdown, resolve: () => undefined }],
    }));
  };
  const pickStep = (e: React.MouseEvent<HTMLButtonElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    openMenu(b.left, b.bottom + 4, STEP_KINDS.map((k) => ({ label: k.label, title: k.hint, icon: ICON[k.type], run: () => (k.type === "flow" ? pickFlow() : addNode(k.type)) })), undefined, "menu-tiles");
  };
  const pickOptions = (e: React.MouseEvent<HTMLButtonElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    openMenu(b.left, b.bottom + 4, [
      { label: "Run with data… — once per row of a CSV or JSON", icon: "database", run: () => setWithData(true) },
      { label: "Export… — the flow and its requests, to share", icon: "upload", run: () => setExporting(true) },
      { label: "Debug — what each step left in the last run", icon: "bug", key: debug ? "On" : "Off", run: () => setDebug(!debug) },
    ]);
  };
  const ext = { w: Math.max(0, ...f.nodes.map((n) => n.x + wOf(n))) + 800, h: Math.max(0, ...f.nodes.map((n) => n.y + hOf(n))) + 600 };
  // The step whose result the panel shows: the one picked in Last run, else the one running now, else the last one that ran.
  let order = f.nodes;
  try { order = flowOrder(f); } catch { /* a loop: keep them as they are */ }
  // A run with data: a node under the flow (not one of its steps) feeding its first steps a row at a time.
  const dataAt = dataRun && order.length ? dataLive ?? f.dataAt ?? { x: order[0].x, y: Math.max(...f.nodes.map((n) => n.y + hOf(n))) + 60 } : undefined;
  // Dragged by its head or background (not its search, buttons or rows): where it sits is kept with the flow.
  const grabData = (e: React.PointerEvent) => {
    if (e.button !== 0 || !dataAt) return;
    const sx = e.clientX, sy = e.clientY, x0 = dataAt.x, y0 = dataAt.y;
    let to: { x: number; y: number } | undefined;
    drag((ev) => {
      const dx = (ev.clientX - sx) / zoomRef.current, dy = (ev.clientY - sy) / zoomRef.current;
      if (!to && Math.abs(dx) + Math.abs(dy) < 4) return;
      to = { x: snap(x0 + dx), y: snap(y0 + dy) };
      setDataLive(to);
    }, () => { setDataLive(undefined); if (to) save({ dataAt: to }); });
  };
  const ran = runs ? order.filter((n) => runs[n.id]) : [];
  const latest = runs ? ran.filter((n) => runs[n.id].state === "running").at(-1) ?? ran.filter((n) => runs[n.id].state !== "skipped").at(-1) ?? ran.at(-1) : undefined;
  // view: a step's id, or "<id>#<i>" — one go in its chain (first go, sign-in, again).
  const [vid, vi] = (view ?? "").split("#");
  const viewed = f.nodes.find((n) => n.id === vid && runs?.[n.id]);
  const focus = viewed ?? latest;
  const focusRun = focus ? (viewed && vi !== undefined ? runs?.[focus.id]?.chain?.[Number(vi)] : undefined) ?? runs?.[focus.id] : undefined;
  const editNode = f.nodes.find((n) => n.id === edit);
  // The shown step's script failed reading a field of undefined: one click makes that chain optional —
  // in the request's own script, or in this step's.
  const fix = (() => {
    if (!focus || !focusRun?.error || running) return undefined;
    const e = scriptOf(focusRun.error) ?? (focus.type === "script" ? { target: "step" as const, message: focusRun.error } : undefined);
    if (!e) return undefined;
    const again = (apply: () => void) => () => { apply(); runIt(); };
    if (e.target === "step") {
      const q = quickFix(e.message, focus.script ?? "");
      if (!q) return undefined;
      const apply = () => { updateNode(focus.id, { script: q.code }); useApp.getState().notify(`Fixed the step's script: ${q.to}`); };
      return { from: q.from, to: q.to, apply, again: again(apply), againLabel: "Fix & run again" };
    }
    const rq = items.find((i) => i.id === focus.ref && i.kind === "request");
    if (!rq) return undefined;
    const d = reqOf(rq), target = e.target;
    const q = quickFix(e.message, d[target]);
    if (!q) return undefined;
    const apply = () => { useBee.getState().patch(rq.id, { data: { ...d, [target]: q.code } }); useApp.getState().notify(`Fixed “${rq.name}”'s script: ${q.to}`); };
    return { from: q.from, to: q.to, apply, again: again(apply), againLabel: "Fix & run again" };
  })();
  // Nothing to show before a first run: no last run, no recent runs, no run with data.
  const hasRun = running || !!hist?.length || Object.keys(liveRuns ?? {}).length > 0 || !!dataRun;
  const showPanel = panel && hasRun;
  return (
    <div className="bq-page">
      <div className="bq-flow-top">
        <div className="bq-flow-l">
        <NameField item={item} />
        {(profiles.length > 0 || f.profile) && (
          <label className="bq-flow-prof" title="Whose username, password… the steps use — a step can pick its own">
            <Icon name="user" size={12} />
            <SearchSelect value={f.profile ?? ""} title="The flow's profile" onChange={(v) => setFlowProfile(v || undefined)} options={[
              { v: "", label: `Profile in use${profName(inUse) ? ` (${profName(inUse)})` : ""}` },
              ...profiles.map((p) => ({ v: p.id, label: p.name })),
              ...(f.profile && !profName(f.profile) ? [{ v: f.profile, label: "(not in this environment)" }] : []),
            ]} />
          </label>
        )}
        <button type="button" className={"btn sm ghost bq-flow-jar" + (f.ownJar ? " on" : "")} aria-pressed={!!f.ownJar}
          title={"Each run (each row of a run with data) gets cookie jars of its own — empty to start with, cleared when it ends — instead of the environment's and profile's" + (f.ownJar ? "\nOn" : "\nOff")}
          onClick={() => save({ ownJar: !f.ownJar || undefined })}><Icon name="lock" size={12} />Own cookies</button>
        <button className="btn ghost icon" disabled={!f.nodes.length} title="Run with data — once per row of a CSV or JSON (one after another or in parallel)" onClick={() => setWithData(true)}><Icon name="database" size={13} /></button>
        </div>
        <div className="bq-flow-c">
          {running
            ? <>
              <button className={"btn sm bq-run" + (paused ? " primary" : "")} title={paused ? "Go on from the next step" : "Pause before the next step (or row) — the one running ends first"}
                onClick={() => { const B = useBee.getState(); if (paused) B.resume(item.id); else B.pause(item.id); }}>
                <Icon name={paused ? "play" : "pause"} size={12} />{paused ? "Resume" : "Pause"}
              </button>
              <button className="btn sm bq-run" onClick={() => useBee.getState().stop(item.id)}><Icon name="stop" size={12} />Stop</button>
            </>
            : <>
              <button className="btn sm primary bq-run" disabled={!f.nodes.length} title={rerun ? "Runs the Data node's rows again — × on it puts them away" : undefined} onClick={runIt}>
                <Icon name="play" size={12} />{rerun ? `Run ${rerun.data.rows.length} row${rerun.data.rows.length === 1 ? "" : "s"}` : "Run flow"}
              </button>
            </>}
        </div>
        <div className="bq-flow-r">
          {selEdge && <button className="btn sm ghost" title="Remove the selected arrow" onClick={() => removeEdge(selEdge)}><Icon name="trash" size={12} /><span className="bq-lbl">Remove arrow</span></button>}
          <button className="btn sm" onClick={pickRequest} title="Add a step that sends a saved request"><Icon name="send" size={12} /><span className="bq-lbl">Request step</span><Icon name="chevD" size={10} /></button>
          <button className="btn sm" onClick={pickStep} title="Steps between requests: transform, wait…"><Icon name="plus" size={12} /><span className="bq-lbl">Add step</span><Icon name="chevD" size={10} /></button>
          <button className="btn sm ghost" onClick={pickOptions} title={"Export, debug…" + (debug ? "\nDebug is on" : "")}><Icon name="more" size={12} /><span className="bq-lbl">Options</span><Icon name="chevD" size={10} /></button>
          <button className={"btn sm ghost icon" + (showPanel ? " on" : "")} disabled={!hasRun} title={hasRun ? "The bottom panel: steps, recent runs and the result" : "The bottom panel opens once the flow has run"} onClick={() => setPanel(!panel)}><Icon name="rows" size={13} /></button>
        </div>
      </div>
      <div ref={mainRef} className={"bq-flow-main" + (showPanel ? " with-panel" : "")}
        style={showPanel && panelH ? { ["--bq-panel-h" as string]: `min(${panelH}px, calc(100% - 182px))` } : undefined}>
        <div className="bq-canvas" ref={box} tabIndex={0} onPointerDown={panStart} onKeyDown={onKey}>
          <div className="bq-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
            <svg className="bq-edges" width={ext.w} height={ext.h}>
              {f.edges.map((ed) => {
                const a = pos(ed.from), b = pos(ed.to);
                if (!a || !b) return null;
                const k = ek(ed);
                const g = edgeGeo(a, b, ed.port), d = g.d;
                // From a branch, only the way it took lights up.
                const went = runs?.[ed.from]?.state === "ok" && (a.type !== "branch" || (runs?.[ed.from]?.route ?? "else") === (ed.port ?? "else"));
                return (
                  <g key={k} className={"bq-edge" + (selEdge === k ? " sel" : "") + (went && runs?.[ed.to] ? " ok" : "") + (went && runs?.[ed.to]?.state === "running" ? " flowing" : "")}
                    onPointerDown={(e) => { e.stopPropagation(); box.current?.focus(); setSelEdge(k); setSel(undefined); }}>
                    <path className="hit" d={d} />
                    <path d={d} />
                    <path className="head" d={headPath(g)} />
                  </g>
                );
              })}
              {link && (() => { const a = pos(link.from); return a ? <path className="bq-edge-new" d={curve(a.x + wOf(a), a.y + portY(a, link.port), link.x, link.y)} /> : null; })()}
              {dataAt && f.nodes.filter((n) => !f.edges.some((e) => e.to === n.id)).map((n0) => {
                // The Data node into each first step: a row at a time.
                const n = pos(n0.id) ?? n0, sx = dataAt.x + 30, sy = dataAt.y, ex = n.x, ey = n.y + H / 2;
                return <path key={"data-" + n.id} className={"bq-edge-data" + (running ? " flowing" : "")} d={`M${sx},${sy} C${sx},${sy - 70} ${ex - 70},${ey} ${ex},${ey}`} />;
              })}
            </svg>
            {f.nodes.map((n0) => {
              const n = pos(n0.id) ?? n0;
              const st = runs?.[n.id];
              const rq = n.type === "request" ? items.find((i) => i.id === n.ref && i.kind === "request") : undefined;
              const rd = rq ? reqOf(rq) : undefined;
              const subFlow = boxed(n) ? items.find((i) => i.id === n.flowRef && i.kind === "flow") : undefined;
              const wcfg = n.onWhen ? n : !boxed(n) && rd?.onWhen ? rd : undefined; // ⚡: the step's own, else its request's
              return (
                <Fragment key={n.id}>
                <div data-step={n.id} className={`bq-node t-${n.type}${sel === n.id ? " sel" : ""}${st ? " s-" + st.state : ""}`} style={{ left: n.x, top: n.y, width: wOf(n), height: hOf(n) }}
                  onPointerDown={grab(n0)} onDoubleClick={(e) => { e.stopPropagation(); setEdit(n.id); }} title={st?.error}>
                  <span className="bq-port in" />
                  <div className="bq-node-head">
                    <span className="bq-ico"><Icon name={ICON[n.type]} size={11} stroke={2} /></span>
                    <b className="ellipsis">{n.name}</b>
                    {n.when && <span className="bq-if" title={"Runs only if " + n.when}>if</span>}
                    {n.retry && <span className="bq-if" title={`Tries again${n.retry.onError !== false ? " on no answer, 429 or 5xx" : ""}${n.retry.until ? ` until ${n.retry.until}` : ""} — up to ${n.retry.times ?? 3} more times`}>↻</span>}
                    {wcfg && <button type="button" className={"bq-retry" + (peeking(n.id) ? " on" : "")}
                      title={`When ${wcfg.onWhen}: runs ${items.find((i) => i.id === wcfg.onRun)?.name ?? "nothing yet"}${wcfg.onAgain !== false ? ", then this step again" : ""}${wcfg === rd ? " (set on the request)" : ""}\nClick to ${peeking(n.id) ? "hide" : "show"} it above the step`}
                      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); setWhenPeek((p) => ({ ...p, [n.id]: !p[n.id] })); }}>⚡</button>}
                    {n.profile && (n.profile !== f.profile
                      ? <span className="bq-prof warn" title={`Signs in as its own profile, not the flow's (${profName(f.profile) ?? "the one in use"})`}>{profName(n.profile) ?? "?"}</span>
                      : <span className="bq-prof" title="The flow's profile">{profName(n.profile) ?? "?"}</span>)}
                    {n.type === "save" && (() => {
                      const p = saveFile(n, st), xl = !!p && /\.xlsx?$/i.test(p);
                      return <button type="button" className="btn ghost xs icon" disabled={!p || xl}
                        title={!p ? (n.file?.includes("{{") ? "Its name has {{variables}} — run the flow first" : "Pick its file first") : xl ? "Excel files don't open in Files — it shows text files" : `Open ${p.split("/").pop()} in Files`}
                        onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (p) void useFiles.getState().open(p); }}><Icon name="file" size={11} /></button>;
                    })()}
                    {n.type === "totp" && <button type="button" className="btn ghost xs icon" title="Show the code now" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); void showOtp(n); }}><Icon name="nodeOtp" size={11} /></button>}
                    {st && <StateDot state={st.state} title={st.error} />}
                  </div>
                  <div className="bq-node-sub ellipsis">
                    {boxed(n) ? (subFlow ? <span className="ellipsis">runs <b>{subFlow.name}</b></span> : <span className="bq-warn">{n.flowRef ? "flow deleted" : "pick a flow"}</span>)
                      : n.type === "request" ? (rd ? <><MethodBadge method={rd.proto === "grpc" ? "gRPC" : rd.proto === "ws" ? "WS" : rd.method} /><span className="mono ellipsis">{rd.url.replace(/^https?:\/\//, "") || "no URL"}</span></> : <span className="bq-warn">{n.ref ? "request deleted" : "pick a request"}</span>)
                      : n.type === "alert" ? `visualize · ${VIEWERS.find((v) => v.id === n.viewer)?.label ?? (n.viewer === "custom" ? "Text" : "auto")}`
                      : n.type === "save" ? `save · ${n.fileFormat ?? "csv"} → ${n.file?.trim() ? n.file.split("/").pop() : "pick a file"}${n.append ? " (adds)" : ""}${st?.saved ? ` · ${st.saved.rows} rows` : ""}`
                      : n.type === "popup" ? `alert · pop-up${n.pause ? ", blocks" : ""}`
                      : n.type === "totp" ? `totp · ${n.digits ?? 6} digits / ${n.period ?? 30}s → {{${n.saveAs || "otp"}}}`
                      : n.type === "loop" || n.type === "extract" || n.type === "assert" || n.type === "crypto" ? stepSub(n, st, items)
                      : n.type === "branch" ? `branch · ${waysOf(n).length} ways` : n.type === "script" ? (st?.state === "ok" && st.output !== undefined ? <span className="mono ellipsis" title={peek(st.output, 2000)}>→ {peek(st.output)}</span> : "script — transform, test, set variables") : st?.state === "running" && st.until ? <><Countdown until={st.until} /><button type="button" className="btn ghost xs" title="Stop waiting — go on to the next step now" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); skipWait(n.id); }}>Skip</button></> : `wait ${n.ms ?? 1000} ms`}
                  </div>
                  {boxed(n) && <MiniFlow f={flowOf(subFlow)} runs={st?.sub} size={{ w: wOf(n) - 20, h: hOf(n) - H - 8 }} />}
                  {boxed(n) && <span className="bq-resize" title="Drag to resize · double-click: the default size" onPointerDown={resize(n0)}
                    onDoubleClick={(e) => { e.stopPropagation(); updateNode(n.id, { w: undefined, h: undefined }); }} />}
                  {n.type === "alert" && (
                    <div className="bq-viewbox" title="Double-click to open it big" onPointerDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => { e.stopPropagation(); if (st?.state === "ok") openView(n, st); }}>
                      {st?.state === "ok" ? <ViewOf n={n} st={st} /> : <span className="faint">{st?.state === "running" ? "…" : st?.state === "skipped" ? "Skipped" : "Run the flow — what comes in shows here"}</span>}
                    </div>
                  )}
                  {st?.ms !== undefined && st.state !== "running" && <span className="bq-node-ms mono">{fmtMs(st.ms)}{st.res?.status ? " · " + st.res.status : ""}</span>}
                  {n.type === "branch"
                    ? waysOf(n).map((w, i) => (
                        <span key={w.id} className={"bq-bport" + (st?.route === w.id ? " taken" : "")} style={{ top: PORT_TOP + PORT_GAP * i }} title={`Drag to the step to call when “${w.label}”`}>
                          <span className="ellipsis">{w.label}</span>
                          <span className="bq-port out" onPointerDown={pull(n0, w.id)} />
                        </span>
                      ))
                    : <span className="bq-port out" title="Drag to the next step" onPointerDown={pull(n0)} />}
                </div>
                {wcfg && peeking(n.id) && (() => {
                  const t = items.find((i) => i.id === wcfg.onRun && (i.kind === "request" || i.kind === "flow")), fl = t?.kind === "flow";
                  return <WhenGhost n={n} cfg={wcfg} target={t} st={st} at={ghostAt(n, fl)} onMove={dragGhost(n, fl, false)} onSize={dragGhost(n, fl, true)}
                    onReset={() => updateNode(n.id, { whenAt: n.whenAt ? { x: n.whenAt.x, y: n.whenAt.y } : undefined })} />;
                })()}
                {debug && st && <DebugNote n={n} st={st} hasNext={f.edges.some((e) => e.from === n.id)} />}
                </Fragment>
              );
            })}
            {debug && runs && f.edges.map((ed) => {
              // Debug: what went along the arrow — the output the next step got (its bee.input).
              const a = pos(ed.from), b = pos(ed.to), s = runs[ed.from];
              if (!a || !b || s?.state !== "ok" || s.output === undefined || !runs[ed.to]) return null;
              if (a.type === "branch" && (s.route ?? "else") !== (ed.port ?? "else")) return null;
              const x = (a.x + wOf(a) + b.x) / 2, y = (a.y + portY(a, ed.port) + b.y + hOf(b) / 2) / 2;
              return <div key={"dbg-" + ek(ed)} className="bq-debug edge" style={{ left: x, top: y - 4 }}>{peek(s.output)}</div>;
            })}
            {dataAt && (
              <div className="bq-datanode" style={{ left: dataAt.x, top: dataAt.y, width: DW }} title="Drag to move it" onDoubleClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => { e.stopPropagation(); if (!(e.target as HTMLElement).closest("button, input, .bq-data-rows")) grabData(e); }}>
                <DataRows item={item} sel={dataRow} onPick={(r) => { setPast(undefined); setDataRow(r); }} />
              </div>
            )}
          </div>
          {!f.nodes.length && <div className="bq-canvas-empty">Add a <b>Request step</b> to start.</div>}
          <div className="bq-canvas-hint"><Tip text={"Click a step to select it · double-click for its settings · drag it to move · drag from its ● to the next step · Delete removes what's selected\nScroll or drag the background to move around · " + modGlyph("mod") + " + scroll (or pinch) zooms · + / − / 0 · F fits the whole flow"}>How to edit</Tip></div>
          <div className="bq-zoom" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <button type="button" className="btn ghost xs icon" title="Zoom out (−)" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(zoom / ZOOM_STEP)}>−</button>
            <button type="button" className="btn ghost xs mono bq-zoom-pct" title="Back to 100% (0)" onClick={() => zoomTo(1)}>{Math.round(zoom * 100)}%</button>
            <button type="button" className="btn ghost xs icon" title="Zoom in (+)" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(zoom * ZOOM_STEP)}><Icon name="plus" size={11} /></button>
            <button type="button" className="btn ghost xs icon" title="The whole flow (F)" disabled={!f.nodes.length} onClick={fitAll}><Icon name="maximize" size={11} /></button>
          </div>
        </div>
        {showPanel && <div className="bq-panel-rz" title="Drag to resize the panel · double-click to reset" onPointerDown={resizePanel} onDoubleClick={resetPanelH} />}
        {showPanel && (
          <div className="bq-panel" ref={panelRef}>
            <div className="bq-panel-left">
              <RecentRuns hist={hist} past={pastRun?.id} onClose={() => setPanel(false)}
                onPickRun={(rid) => { setPast(rid); setView(undefined); if (rid) setDataRow(undefined); }}
                onClear={() => { setPast(undefined); setView(undefined); useBee.getState().clearHist(item.id); }} />
            </div>
            <div className="bq-panel-left">
              <FlowSteps order={order} runs={runs} focus={viewed ? view : focus?.id} onPick={setView} hist={hist} past={pastRun?.id} />
            </div>
            <div className="bq-panel-res">
              {focus && focusRun ? <>
                <div className="bq-panel-cap">
                  <StateDot state={focusRun.state} /><b className="mono">{focusRun.name || focus.name}</b>
                  {focus.type === "branch" && focusRun.route && <span className="chip sm">→ {waysOf(focus).find((w) => w.id === focusRun.route)?.label ?? focusRun.route}</span>}
                  <span className="faint ellipsis">{pastRun ? `· ${pastRun.title}, ${clock(pastRun.at)}` : viewed ? "· picked" : running ? "· running now" : "· the last step that ran"}</span>
                  <span className="spacer" />
                  {pastRun && <button type="button" className="btn ghost xs" title="Show the latest run again" onClick={() => { setPast(undefined); setView(undefined); }}>Back to the latest</button>}
                  {viewed && !pastRun && <button type="button" className="btn ghost xs" title="Show the running step (or the last one) again" onClick={() => setView(undefined)}>Follow the run</button>}
                  <button type="button" className="btn ghost xs" title="This step's settings" onClick={() => setEdit(focus.id)}><Icon name="settings" size={11} />Configure</button>
                </div>
                <div className="bq-panel-view">
                  {focus.type === "request" || focusRun.req ? <ResponseView key={view ?? focus.id} run={focusRun} running={focusRun.state === "running"} fix={fix} noChain /> : <OutputView run={focusRun} fix={fix} />}
                </div>
              </> : (
                <div className="bq-res"><div className="bq-res-empty">No result yet</div></div>
              )}
            </div>
          </div>
        )}
      </div>
      {exporting && <ExportDialog item={item} onClose={() => setExporting(false)} />}
      {withData && <DataRunDialog item={item} onClose={() => setWithData(false)} />}
      {picking && <ItemPicker title={picking === "flow" ? "Add a flow step" : "Add a request step"} from={picking === "flow" ? otherFlows : requests} onPick={(x) => addNode(picking, x)} onClose={() => setPicking(undefined)} />}
      {editNode && (
        <Dialog plain wide title="Step settings" onClose={() => setEdit(undefined)}
          foot={<button type="button" className="btn primary" onClick={() => setEdit(undefined)}>Done</button>}>
          <NodeInspector key={editNode.id} n={editNode} flow={f} runs={runs} flows={items.filter((i) => i.kind === "flow" && i.id !== item.id)} requests={requests} profiles={profiles} onChange={(p) => updateNode(editNode.id, p)}
            onDelete={() => { removeNode(editNode.id); setEdit(undefined); }} />
        </Dialog>
      )}
    </div>
  );
}

function NodeInspector({ n, flow, runs, flows, requests, profiles, onChange, onDelete }: { n: FlowNode; flow: FlowData; runs?: Record<string, StepRun>; flows: BeeItem[]; requests: BeeItem[]; profiles: EnvProfile[]; onChange(p: Partial<FlowNode>): void; onDelete(): void }) {
  const sf = n.type === "flow" ? flows.find((i) => i.id === n.flowRef) : undefined;
  return (
    <div className="bq-insp-in">
      <div className="bq-insp-head">
        <Icon name={ICON[n.type]} size={14} />
        <input className="input mono" value={n.name} spellCheck={false} title={`Later steps reach this one as ${n.type === "request" ? `{{steps.${n.name}.body}} · bee.steps.${n.name}.status` : `{{steps.${n.name}.output}} · bee.steps.${n.name}.output`}`} onChange={(e) => onChange({ name: stepName(e.target.value) })} />
        <DeleteButton what="this step" onDelete={onDelete} />
      </div>
      {n.type === "flow" && <>
        <label className="f"><span className="vault-lbl">Flow <Tip text={"Runs here as it is, step by step — to change its steps, open it.\nIts steps share this run's variables (a token it keeps is used after it); this step hands on what its last step that went well gave."} /></span>
          <div className="bq-row">
            <PickField value={n.flowRef} from={flows} title="Run which flow?" placeholder="Pick a flow…" onChange={(flowRef) => onChange({ flowRef })} />
            {n.flowRef && <button type="button" className="btn ghost sm" title="Change its steps on its own page" onClick={() => openItem(n.flowRef)}>Open</button>}
          </div>
        </label>
        {sf && <MiniFlow f={flowOf(sf)} runs={runs?.[n.id]?.sub} big />}
      </>}
      {n.type === "request" && (
        <label className="f"><span className="vault-lbl">Request</span>
          <div className="bq-row">
            <PickField value={n.ref} from={requests} title="Which request does this step send?" placeholder="Pick a saved request…" onChange={(ref) => onChange({ ref })} />
            {n.ref && <button type="button" className="btn ghost sm" onClick={() => openItem(n.ref)}>Open</button>}
          </div>
        </label>
      )}
      {(n.type === "request" || n.type === "flow" || n.type === "totp") && (profiles.length > 0 || n.profile) && (
        <label className="f"><span className="vault-lbl">Profile <Tip text="Whose username, password… this step uses" /></span>
          <SearchSelect value={n.profile ?? ""} title="This step's profile" onChange={(v) => onChange({ profile: v && v !== flow.profile ? v : undefined })} options={[
            { v: "", label: flow.profile ? `The flow's — ${profiles.find((p) => p.id === flow.profile)?.name ?? "?"}` : "The flow's — the one in use" },
            ...profiles.map((p) => ({ v: p.id, label: p.name })),
            ...(n.profile && !profiles.some((p) => p.id === n.profile) ? [{ v: n.profile, label: "(not in this environment)" }] : []),
          ]} />
          {n.profile && n.profile !== flow.profile && <div className="bq-warnline"><Icon name="alert" size={12} />This step signs in as {profiles.find((p) => p.id === n.profile)?.name ?? "another profile"}, not as the flow's {profiles.find((p) => p.id === flow.profile)?.name ?? "profile in use"}.</div>}
        </label>
      )}
      {n.type === "branch" && <BranchWays cases={n.cases ?? []} onChange={(cases) => onChange({ cases })} />}
      {n.type === "alert" && <>
        <label className="f"><span className="vault-lbl">Type <Tip text="How it shows, right on its step, what the step before handed on (it passes it on unchanged). Double-click it on the canvas to open it big." /></span>
          <Select value={n.viewer === "custom" ? "text" : n.viewer ?? ""} onChange={(v) => onChange({ viewer: v || undefined })} options={[
            { value: "", label: "Auto — by what comes in" },
            ...VIEWERS.map((v) => ({ value: v.id, label: v.id === "table" ? "Table / CSV" : v.id === "text" ? "Text — your text, {{variables}} filled in" : v.label + " — " + v.hint })),
          ]} />
        </label>
        {(n.viewer === "text" || n.viewer === "custom") && <OwnText n={n} onChange={onChange} empty="Empty = the data as text." />}
      </>}
      {n.type === "popup" && <>
        <OwnText n={n} onChange={onChange} empty="Empty = what the step before handed on." />
        <label className="bq-check"><input type="checkbox" checked={!!n.pause} onChange={(e) => onChange({ pause: e.target.checked || undefined })} />Block the flow here — when it shows, Resume or Stop</label>
      </>}
      {n.type === "save" && <SaveSettings n={n} flow={flow} runs={runs} onChange={onChange} />}
      {n.type === "totp" && <TotpSettings n={n} onChange={onChange} />}
      {n.type === "delay" && <label className="f"><span className="vault-lbl">Wait (ms)</span><input type="number" className="input" min={0} value={n.ms ?? 1000} onChange={(e) => onChange({ ms: Math.max(0, Number(e.target.value) || 0) })} /></label>}
      {n.type === "loop" && <LoopSettings n={n} flows={flows} requests={requests} onChange={onChange} />}
      {n.type === "extract" && <ExtractRules n={n} onChange={onChange} />}
      {n.type === "assert" && <AssertChecks n={n} flow={flow} requests={requests} onChange={onChange} />}
      {n.type === "crypto" && <CryptoSettings n={n} onChange={onChange} />}
      <label className="f"><span className="vault-lbl">Run only if <Tip text={"A JavaScript condition: input — what the step before handed on, last — that step (status, headers, body), bee.steps.<name>, {{variables}}; empty = always."} /></span>
        <input className="input mono" value={n.when ?? ""} placeholder="last.status === 200" spellCheck={false} onChange={(e) => onChange({ when: e.target.value || undefined })} />
      </label>
      {n.when?.trim() && (
        <label className="f"><span className="vault-lbl">When it's false</span>
          <Select value={n.onFalse ?? ""} onChange={(v) => onChange({ onFalse: (v || undefined) as FlowNode["onFalse"] })} options={[
            { value: "", label: "Skip it and the steps that only follow it" },
            { value: "go", label: "Skip it, go on — the next steps get what came in" },
            { value: "stop", label: "Stop the flow here" },
          ]} />
        </label>
      )}
      {n.type === "request" && <WhenRunSettings n={n} targets={[...flows, ...requests]} fromReq={reqOf(requests.find((r) => r.id === n.ref))} onChange={onChange} />}
      {n.type === "request" && <RetrySettings n={n} onChange={onChange} />}
      {n.type === "request" && (
        <label className="f"><span className="vault-lbl">When the status is an error (4xx, 5xx) <Tip text={"Checked after its “run a request or flow when…” (a 401 signed in again and sent once more: its second go counts). Tests that all pass mean it was expected — it goes on."} /></span>
          <Select value={n.onHttpError ?? ""} onChange={(v) => onChange({ onHttpError: (v || undefined) as FlowNode["onHttpError"] })} options={[
            { value: "", label: "Go on — the next steps get the response" },
            { value: "stop", label: "Stop the flow here — the step fails" },
          ]} />
        </label>
      )}
      {(n.type === "request" || n.type === "script") && (
        <div className="f"><span className="vault-lbl">{n.type === "script" ? "Script" : "Script after the response (this step only)"}</span>
          <CodeBox lang="js" value={n.script ?? ""} onChange={(script) => onChange({ script })} minH={n.type === "script" ? 180 : 110}
            placeholder={n.type === "script" ? "return bee.input;" : 'bee.vars.set("userId", bee.response.json().id);'} />
        </div>
      )}
      <LastRunFields n={n} flow={flow} runs={runs}
        onAddWay={n.type === "branch" ? (when, label) => onChange({ cases: [...(n.cases ?? []), { id: newId(), label, when }] }) : undefined}
        onPick={n.type === "extract" ? { label: "+ var", title: "Keep it as a {{variable}}", run: (x) => onChange({ rules: [...(n.rules ?? []).filter((r) => r.name.trim() || r.path?.trim()), { id: newId(), name: varName(x.path), ...fieldSource(x) }] }) }
          : n.type === "assert" ? { label: "+ check", title: "Check that it is this value (a long text: that it's there)", run: (x) => onChange({ checks: [...(n.checks ?? []), { id: newId(), ...checkFor(x) }] }) }
          : undefined} />
      <ScriptRef />
    </div>
  );
}

/** A Visualize (Type: Text) or Alert step's own text: {{variables}} filled in, plain or Markdown. */
function OwnText({ n, onChange, empty }: { n: FlowNode; onChange(p: Partial<FlowNode>): void; empty: string }) {
  return (
    <div className="f">
      <div className="bq-row">
        <span className="vault-lbl bq-grow">Text <Tip text={`Filled in from this run: {{input.name}} — what the step before handed on, {{login.body.user.email}} (or {{steps.login.…}}) — any earlier step, {{token}} — a variable. Objects go in as JSON; {{input.items.length}} counts a list. ${empty}\nMarkdown: **bold**, # headings, - lists, \`code\`, tables…`} /></span>
        <Seg value={n.textFormat ?? "plain"} onChange={(v) => onChange({ textFormat: v === "md" ? "md" : undefined })}
          options={[{ v: "plain", label: "Plain text" }, { v: "md", label: "Markdown" }]} />
      </div>
      <CodeBox vars lang="text" value={n.template ?? ""} minH={110} onChange={(template) => onChange({ template: template || undefined })}
        placeholder={"Signed in as {{input.user.email}}\n{{input.orders.length}} orders, the first: {{input.orders.0.id}}"} />
    </div>
  );
}

/** A Visualize step's own text from the last run, as its settings are now: undefined = it shows the data (not Type: Text,
 *  or no text); "stale" = its text changed since the run (filled in from that run's variables, so only a run redoes it). */
function viewText(n: FlowNode, st: StepRun): { text: string; markdown: boolean } | "stale" | undefined {
  if ((n.viewer !== "text" && n.viewer !== "custom") || !n.template?.trim()) return undefined;
  if (!st.view || st.view.template !== n.template) return "stale";
  return { text: st.view.text, markdown: n.textFormat === "md" };
}

/** What a Visualize step got in the last run, as its Type says: its own text, or the data in a viewer. */
function ViewOf({ n, st }: { n: FlowNode; st: StepRun }) {
  const t = viewText(n, st);
  if (t === "stale") return <span className="faint">The text changed — run the flow to fill it in</span>;
  if (t) return t.markdown ? <Md text={t.text} linkFiles={false} copy /> : <pre className="bq-pre bq-alert-text">{t.text}</pre>;
  if (st.output === undefined) return <span className="faint">Nothing came in from the step before</span>;
  return <>{viewerFor(n.viewer === "custom" ? "text" : n.viewer, st.output).render(st.output)}</>;
}

/** ⚡ opened: the request or flow a step runs when its condition holds, drawn above it with a dashed line to it —
 *  green or red by how that went in the last run (apart from the step's own result). Double-click opens it. */
function WhenGhost({ n, cfg, target, st, at, onMove, onSize, onReset }: {
  n: FlowNode; cfg: WhenCfg; target?: BeeItem; st?: StepRun;
  /** where it's drawn, from the step's top-left, and its size */ at: { x: number; y: number; w: number; h: number };
  onMove(e: React.PointerEvent): void; onSize(e: React.PointerEvent): void; onReset(): void;
}) {
  const isFlow = target?.kind === "flow";
  const gw = at.w, gh = at.h, x = n.x + at.x, y = n.y + at.y;
  // The dashed line: from its side nearest the step to the step's.
  const sw = wOf(n), sh = hOf(n);
  const [a, b]: [number, number][] = y + gh <= n.y ? [[x + gw / 2, y + gh], [n.x + sw / 2, n.y]]
    : y >= n.y + sh ? [[x + gw / 2, y], [n.x + sw / 2, n.y + sh]]
    : x + gw <= n.x ? [[x + gw, y + gh / 2], [n.x, n.y + sh / 2]]
    : [[x, y + gh / 2], [n.x + sw, n.y + sh / 2]];
  const L = Math.min(a[0], b[0]) - 2, T = Math.min(a[1], b[1]) - 2;
  // What ran between the step's first go and its second.
  const ran = (st?.chain ?? []).filter((c) => !/ · (first|again|try \d+)$/.test(c.name));
  const state = !ran.length ? undefined : ran.some((c) => c.state === "failed") ? "failed" : "ok";
  const d = target?.kind === "request" ? reqOf(target) : undefined;
  return <>
    <svg className={"bq-when-link" + (state ? " s-" + state : "")} style={{ left: L, top: T, width: Math.abs(a[0] - b[0]) + 4, height: Math.abs(a[1] - b[1]) + 4 }}>
      <path d={`M${a[0] - L},${a[1] - T} L${b[0] - L},${b[1] - T}`} />
    </svg>
    <span className="bq-when-cond mono" style={{ left: (a[0] + b[0]) / 2 + 6, top: (a[1] + b[1]) / 2 }}>{cfg.onWhen}</span>
    <div className={"bq-node bq-ghost t-" + (isFlow ? "flow" : "request") + (state ? " s-" + state : "")} style={{ left: x, top: y, width: gw, height: gh }}
      title={target ? `Runs when ${cfg.onWhen}${cfg.onAgain !== false ? ", then the step again" : ""} — drag to move it · double-click to open it` : "Pick what it runs in the step's settings"}
      onPointerDown={onMove} onDoubleClick={(e) => { e.stopPropagation(); openItem(target?.id); }}>
      <div className="bq-node-head">
        <span className="bq-ico"><Icon name={isFlow ? "route" : "nodeRequest"} size={11} stroke={2} /></span>
        <b className="ellipsis">{target?.name ?? "nothing picked"}</b>
        <span className="spacer" />
        {state && <StateDot state={state} title={state === "failed" ? ran.find((c) => c.state === "failed")?.error : undefined} />}
      </div>
      <div className="bq-node-sub ellipsis">
        {d ? <><MethodBadge method={d.proto === "grpc" ? "gRPC" : d.method} /><span className="mono ellipsis">{d.url.replace(/^https?:\/\//, "") || "no URL"}</span></> : isFlow ? "flow" : "—"}
      </div>
      {isFlow && <MiniFlow f={flowOf(target)} runs={Object.fromEntries(ran.map((c) => [c.id, c]))} size={{ w: gw - 20, h: gh - H + 12 }} />}
      {isFlow && <span className="bq-resize" title="Drag to resize · double-click: the default size" onPointerDown={onSize} onDoubleClick={(e) => { e.stopPropagation(); onReset(); }} />}
    </div>
  </>;
}

/** Export: the flow, the requests it sends and the flows it runs — with the environment in use if asked (variables and
 *  profiles, values included) — as a file or on the clipboard, maybe encrypted with a password (see seal.ts). */
function ExportDialog({ item, onClose }: { item: BeeItem; onClose(): void }) {
  const env = useBee((b) => b.items.find((i) => i.id === b.envId && i.kind === "env"));
  const [withEnv, setWithEnv] = useState(false);
  const [lock, setLock] = useState(false);
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const bad = !lock ? "" : pass.length < 8 ? "At least 8 characters" : pass !== again ? "The two passwords differ" : "";
  const go = async (to: "file" | "copy") => {
    if (bad) return;
    setBusy(true);
    try {
      await useBee.getState().flush();
      const { flowFile, flowFileName } = await import("../../lib/beequest/flowfile");
      const b = useBee.getState(), it = b.items.find((i) => i.id === item.id) ?? item;
      let text = JSON.stringify(flowFile(it, b.items, withEnv ? env : undefined), null, 2) + "\n";
      if (lock) { const { seal } = await import("../../lib/beequest/seal"); text = JSON.stringify(await seal(text, pass), null, 2) + "\n"; }
      if (to === "copy") await copy(text, lock ? "the encrypted flow" : "the flow as JSON");
      else {
        const path = await api.saveTextFileAs(flowFileName(it.name), "");
        if (!path) return;
        await api.writeLooseFile(path, text, "utf-8", 0, true);
        useApp.getState().notify("Saved " + path);
      }
      onClose();
    } catch (e) { useApp.getState().fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog plain title={`Export “${item.name}”`} onClose={onClose} onSubmit={() => void go("file")}
      foot={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn" disabled={busy || !!bad} onClick={() => void go("copy")}><Icon name="copy" size={12} />Copy</button>
        <button type="submit" className="btn primary" disabled={busy || !!bad}><Icon name="upload" size={12} />Save as a file…</button>
      </>}>
      <div className="hint">Its steps, the requests they send and the flows they run — Import makes what's missing.</div>
      <label className="bq-check"><input type="checkbox" checked={withEnv && !!env} disabled={!env} onChange={(e) => setWithEnv(e.target.checked)} />
        {env ? <>With the environment “{env.name}” — keys and values</> : "With the environment — none is in use"}
        <Tip text={`Its variables and profiles, values included; values from a linked Vault env set stay in the ${secretStore}. On import it's made — or, one of that name being there, given what it lacks (its own values stay).`} />
      </label>
      {withEnv && env && !lock && <div className="bq-warnline"><Icon name="alert" size={12} />Its values go in as plain text — encrypt the file if any is a secret.</div>}
      <label className="bq-check"><input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} />Encrypt with a password
        <Tip text="AES-256-GCM, its key made from the password (PBKDF2-SHA-256, 310 000 rounds). The password isn't kept anywhere — without it the file can't be imported." />
      </label>
      {lock && <div className="bq-grid2">
        <label className="f"><span className="vault-lbl">Password</span><SecretField autoFocus what="password" value={pass} onChange={setPass} /></label>
        <label className="f"><span className="vault-lbl">Again</span><SecretField what="password" value={again} onChange={setAgain} /></label>
      </div>}
      {bad && (pass || again) && <div className="hint">{bad}</div>}
    </Dialog>
  );
}

/** The steps a step comes after (along the arrows, back to the start), nearest first. */
function upstream(flow: FlowData, id: string): FlowNode[] {
  const seen = new Set<string>(), out: FlowNode[] = [];
  let level = [id];
  while (level.length) {
    const next: string[] = [];
    for (const e of flow.edges) {
      if (!level.includes(e.to) || seen.has(e.from)) continue;
      seen.add(e.from); next.push(e.from);
      const s = flow.nodes.find((x) => x.id === e.from);
      if (s) out.push(s);
    }
    level = next;
  }
  return out;
}

/** A value's leaves as paths (arrays: their first item), at most `max`. */
function leaves(v: unknown, path: string[] = [], out: { path: string[]; value: unknown }[] = [], max = 80): { path: string[]; value: unknown }[] {
  if (out.length >= max) return out;
  if (Array.isArray(v)) { if (v.length && path.length < 8) leaves(v[0], [...path, "0"], out, max); else out.push({ path, value: v }); }
  else if (v && typeof v === "object" && path.length < 8) for (const [k, x] of Object.entries(v)) leaves(x, [...path, k], out, max);
  else out.push({ path, value: v });
  return out;
}
const jsPath = (p: string[]) => p.map((s) => (/^\d+$/.test(s) ? `[${s}]` : /^[A-Za-z_$][\w$]*$/.test(s) ? "." + s : `[${JSON.stringify(s)}]`)).join("");
const preview = (v: unknown) => { const s = typeof v === "string" ? JSON.stringify(v) : v === undefined ? "undefined" : JSON.stringify(v); return s.length > 48 ? s.slice(0, 47) + "…" : s; };

/** A field of the last run, picked: the step it's from, where in its result (body / status / headers / output…), its value. */
type Field = { step: FlowNode; path: string[]; value: unknown; parent: boolean };
/** Where a Set variables rule or an Assert check reads that field: the step before's body, status, a header, what
 *  came in — or, from a step further back, JavaScript. */
function fieldSource(x: Field): { from: "body" | "header" | "status" | "input" | "js"; path?: string } {
  if (!x.parent) return { from: "js", path: `bee.steps.${x.step.name}${jsPath(x.path)}` };
  const [head, ...rest] = x.path;
  if (head === "status") return { from: "status" };
  if (head === "headers") return { from: "header", path: rest[0] };
  return { from: head === "body" ? "body" : "input", path: rest.map((s, i) => (/^\d+$/.test(s) ? `[${s}]` : (i ? "." : "") + s)).join("") };
}
const varName = (path: string[]) => stepName([...path].reverse().find((s) => !/^\d+$/.test(s)) ?? "value");
const checkFor = (x: Field): Omit<AssertCheck, "id"> => {
  const s = fieldSource(x);
  const long = typeof x.value === "string" && x.value.length > 40; // a token changes every time: that it's there
  return { target: s.from, path: s.path, ...(long ? { op: "exists" as const } : { op: "eq" as const, value: JSON.stringify(x.value) ?? "null" }) };
};

/** The line under a Loop, Set variables, Assert or Crypto step's name. */
function stepSub(n: FlowNode, st: StepRun | undefined, items: BeeItem[]): string {
  if (n.type === "loop") {
    const t = items.find((i) => i.id === (n.flowRef ?? n.ref)), goes = st?.chain?.length;
    return `${n.loopMode === "while" ? "while" : "for each"} → ${t ? t.name : n.flowRef || n.ref ? "deleted" : "pick what it runs"}${goes ? ` · ${goes} go${goes === 1 ? "" : "es"}` : ""}`;
  }
  if (n.type === "extract") {
    const names = (n.rules ?? []).filter((r) => r.name.trim()).map((r) => `{{${r.name.trim()}}}`);
    return names.length ? "set " + names.join(", ") : "set variables — none yet";
  }
  if (n.type === "assert") {
    const k = (n.checks ?? []).filter((c) => !c.off).length, ok = st?.tests.filter((t) => t.ok).length;
    return `${k} check${k === 1 ? "" : "s"}${st?.tests.length ? ` · ${ok}/${st.tests.length} passed` : ""}${n.soft ? " · soft" : ""}`;
  }
  const op = n.cryptoOp ?? "hmac", c = CRYPTO_OPS.find((x) => x.v === op);
  return `${c?.label ?? op}${op === "hmac" || op === "hash" ? " " + (n.algorithm ?? "SHA-256") : ""} → {{${n.saveAs || c?.base || "result"}}}`;
}

/** What the steps before this one gave in the last run, as paths ready to use: {{steps.login.body.token}}, bee.steps.login.body.token, or a branch way. */
function LastRunFields({ n, flow, runs, onAddWay, onPick }: { n: FlowNode; flow: FlowData; runs?: Record<string, StepRun>; onAddWay?(when: string, label: string): void; /** a button on each field: Set variables' "+ var", Assert's "+ check" */ onPick?: { label: string; title: string; run(f: Field): void } }) {
  const [q, setQ] = useState("");
  const before = upstream(flow, n.id);
  const parents = new Set(flow.edges.filter((e) => e.to === n.id).map((e) => e.from));
  const rows = before.flatMap((s) => {
    const r = runs?.[s.id];
    if (!r || r.state === "skipped" || r.state === "running") return [];
    let data: Record<string, unknown> = {};
    if (r.res && !r.res.error) { const st = stepOf(r.res); data = { body: st.body, status: st.status, headers: st.headers }; }
    else if (r.output !== undefined) data = { output: r.output };
    return leaves(data).map((l) => ({ step: s, ...l }));
  }).slice(0, 80);
  const ql = q.trim().toLowerCase();
  const shown = ql ? rows.filter((r) => (r.step.name + "." + r.path.join(".")).toLowerCase().includes(ql) || preview(r.value).toLowerCase().includes(ql)) : rows;
  return (
    <details className="bq-ref bq-lastrun" open={rows.length > 0}>
      <summary>From the last run <Tip text={"What the steps before gave, ready to use — copy as {{…}} for a request, or as JS for a script or a condition"} /></summary>
      {!rows.length ? <div className="hint">{before.length ? "No run yet" : "No step before this one"}</div> : <>
        {rows.length >= 12 && <input className="input bq-field-q" value={q} placeholder="Filter…" spellCheck={false} onChange={(e) => setQ(e.target.value)} />}
        <div className="bq-fields">
          {shown.map((r) => {
            const tpl = `steps.${r.step.name}.${r.path.join(".")}`;
            const js = `bee.steps.${r.step.name}${jsPath(r.path)}`;
            const lhs = parents.has(r.step.id) ? "last" + jsPath(r.path) : js;
            return (
              <div key={tpl} className="bq-field">
                <span className="mono ellipsis bq-grow" title={tpl}>{r.step.name}.{r.path.join(".")}</span>
                <span className="mono faint ellipsis bq-field-v" title={preview(r.value)}>{preview(r.value)}</span>
                <button type="button" className="btn ghost xs" title={`Copy {{${tpl}}} — for a request's URL, headers, body`} onClick={() => void copy(`{{${tpl}}}`, `{{${tpl}}}`)}>{"{{ }}"}</button>
                <button type="button" className="btn ghost xs" title={`Copy ${js} — for a script or a condition`} onClick={() => void copy(js, js)}>JS</button>
                {onAddWay && <button type="button" className="btn ghost xs" title="Add a way taken when it is this value"
                  onClick={() => onAddWay(`${lhs} === ${JSON.stringify(r.value) ?? "undefined"}`, String(r.value ?? r.path[r.path.length - 1]).slice(0, 20))}>+ way</button>}
                {onPick && <button type="button" className="btn ghost xs" title={onPick.title} onClick={() => onPick.run({ step: r.step, path: r.path, value: r.value, parent: parents.has(r.step.id) })}>{onPick.label}</button>}
              </div>
            );
          })}
          {!shown.length && <div className="hint">Nothing matches.</div>}
        </div>
      </>}
    </details>
  );
}

const SECRETISH = /token|secret|passw|otp|api[-_]?key|cookie|session/i;

const peek = (v: unknown, max = 60) => { const s = typeof v === "string" ? v : JSON.stringify(v) ?? String(v); return s.length > max ? s.slice(0, max - 1) + "…" : s; };
type DebugLine = { k: string; v: string; cls?: string };

/** Debug mode: what a step left, faint around it on the canvas — above, the variables it set; below, its status (and
 *  its response or output when no arrow carries it on), the way it took, why it failed or was skipped. */
function DebugNote({ n, st, hasNext }: { n: FlowNode; st: StepRun; hasNext: boolean }) {
  if (st.state === "running") return null;
  const below: DebugLine[] = [];
  if (st.error && st.state !== "ok") below.push({ k: st.state === "skipped" ? "skip" : "✗", v: st.error, cls: st.state === "failed" ? "bad" : undefined });
  if (st.res && !st.res.error) below.push({ k: String(st.res.status), v: hasNext ? st.res.statusText ?? "" : peek(stepOf(st.res).body ?? "") });
  else if (!hasNext && st.output !== undefined && n.type !== "branch") below.push({ k: "→", v: peek(st.output) });
  if (st.route) below.push({ k: "→", v: waysOf(n).find((w) => w.id === st.route)?.label ?? st.route });
  const above: DebugLine[] = [];
  const set = Object.entries(st.setVars ?? {});
  for (const [k, v] of set.slice(0, 5)) {
    const hide = SECRETISH.test(k) && typeof v === "string" && v.length > 8; // a token: its start only
    above.push({ k: k + " =", v: hide ? JSON.stringify((v as string).slice(0, 8) + "…") : peek(typeof v === "string" ? JSON.stringify(v) : v), cls: "var" });
  }
  if (set.length > 5) above.push({ k: "", v: `+${set.length - 5} more` });
  const w = Math.max(wOf(n), 240);
  const lines = (l: DebugLine[]) => l.map((x, i) => <div key={i} className={"bq-debug-l" + (x.cls ? " " + x.cls : "")}><span className="k">{x.k}</span> <span className="v">{x.v}</span></div>);
  return <>
    {above.length > 0 && <div className="bq-debug above" style={{ left: n.x, top: n.y - 6, width: w }}>{lines(above)}</div>}
    {below.length > 0 && <div className="bq-debug" style={{ left: n.x, top: n.y + hOf(n) + 6, width: w }}>{lines(below)}</div>}
  </>;
}

/** When this step's result matches (last.status === 401), run a saved request or flow — sign in again — then this step once more. */
function WhenRunSettings({ n, targets, fromReq, onChange }: { n: FlowNode; targets: BeeItem[]; fromReq?: WhenCfg; onChange(p: Partial<FlowNode>): void }) {
  // Its request has one of its own: used unless this step sets one.
  const inherited = !n.onWhen && fromReq?.onWhen
    ? <>Its request already runs <b>{targets.find((i) => i.id === fromReq.onRun)?.name ?? "nothing"}</b> when <span className="mono">{fromReq.onWhen}</span> — set one here to do something else in this flow.</>
    : undefined;
  return <WhenRunBox value={n} targets={targets} onChange={onChange} hint={inherited} />;
}

/** A TOTP step's code right now, from the environment in use (its own profile, if it has one). */
async function otpNow(n: FlowNode): Promise<string> {
  const p = parseOtpauth(fill(n.secret ?? "", await scopeNow(n.profile)));
  if (!p.secret || p.secret.includes("{{")) throw new Error("No secret — or its {{variable}} isn't in the environment in use");
  const t = await totp(p.secret, { digits: n.digits ?? p.digits, period: n.period ?? p.period, algorithm: n.algorithm ?? p.algorithm });
  return `${t.code} · ${t.left}s left`;
}
async function showOtp(n: FlowNode) {
  try {
    const s = await otpNow(n), code = s.split(" ")[0];
    useApp.getState().notify(`${n.name}: ${s}`, [{ label: "Copy", run: () => void copy(code, "the code") }]);
  } catch (e) { useApp.getState().fail(e); }
}

/** A Wait step running: the time left, ticking. */
function Countdown({ until }: { until: number }) {
  const [, tick] = useState(0);
  const shown = useShown(); // a hidden tab's countdown doesn't tick: it reads the time left when shown again
  useEffect(() => { if (!shown) return; const t = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(t); }, [shown]);
  return <span className="mono">⏳ {(Math.max(0, until - Date.now()) / 1000).toFixed(1)} s left</span>;
}

/** A TOTP step's settings, and the code it would make right now (to check the secret against the phone). */
function TotpSettings({ n, onChange }: { n: FlowNode; onChange(p: Partial<FlowNode>): void }) {
  const [now, setNow] = useState<string>();
  const test = async () => {
    try { setNow(await otpNow(n)); } catch (e) { setNow(e instanceof Error ? e.message : String(e)); }
  };
  const num = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
  return <>
    <label className="f"><span className="vault-lbl">Secret <Tip text={`Base32, or the QR code's otpauth:// link; {{variables}} work.\nKeep it in the environment as a secret variable ({{totpSecret}}), then send {{${n.saveAs || "otp"}}} in the next request — e.g. "code": "{{${n.saveAs || "otp"}}}".`} /></span>
      <input className="input mono" value={n.secret ?? ""} placeholder="{{totpSecret}}" spellCheck={false} onChange={(e) => { setNow(undefined); onChange({ secret: e.target.value || undefined }); }} />
    </label>
    <div className="bq-grid2">
      <label className="f"><span className="vault-lbl">Keep it as</span><input className="input mono" value={n.saveAs ?? ""} placeholder="otp" spellCheck={false} onChange={(e) => onChange({ saveAs: stepName(e.target.value) || undefined })} /></label>
      <label className="f"><span className="vault-lbl">Digits</span>
        <Select value={String(n.digits ?? "")} onChange={(v) => onChange({ digits: num(v) })}
          options={[{ value: "", label: "From the link, else 6" }, ...[6, 7, 8].map((d) => ({ value: String(d), label: String(d) }))]} />
      </label>
      <label className="f"><span className="vault-lbl">Every (s)</span><input type="number" className="input" min={1} value={n.period ?? ""} placeholder="30" onChange={(e) => onChange({ period: num(e.target.value) })} /></label>
      <label className="f"><span className="vault-lbl">Algorithm</span>
        <Select value={n.algorithm ?? ""} onChange={(v) => onChange({ algorithm: (v || undefined) as FlowNode["algorithm"] })}
          options={[{ value: "", label: "From the link, else SHA-1" }, ...(["SHA-1", "SHA-256", "SHA-512"] as const).map((a) => ({ value: a, label: a }))]} />
      </label>
      <label className="f"><span className="vault-lbl">Fresh code if ≤ N s left</span><input type="number" className="input" min={0} value={n.fresh ?? ""} placeholder="3" onChange={(e) => onChange({ fresh: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value) || 0) })} /></label>
    </div>
    <div className="bq-row">
      <button type="button" className="btn sm" onClick={() => void test()}><Icon name="nodeOtp" size={12} />Show the code now</button>
      {now && <span className="mono">{now}</span>}
    </div>
  </>;
}

/** A Loop step: what it runs, and over what — each item of a list, or again while a condition holds. */
function LoopSettings({ n, flows, requests, onChange }: { n: FlowNode; flows: BeeItem[]; requests: BeeItem[]; onChange(p: Partial<FlowNode>): void }) {
  const target = n.flowRef ?? n.ref;
  const whileMode = n.loopMode === "while";
  const num = (v: string) => (Number(v) > 0 ? Math.round(Number(v)) : undefined);
  return <>
    <label className="f"><span className="vault-lbl">Runs <Tip text={"A saved flow (step by step) or request, once per go — with this run's variables and environment; {{item}} and {{index}} are the go's.\nA flow's first steps get the item as bee.input. It hands on the list of what each go gave."} /></span>
      <div className="bq-row">
        <PickField value={target} from={[...flows, ...requests]} title="Run which flow or request?" placeholder="Pick a flow or request…"
          onChange={(id) => onChange(flows.some((f) => f.id === id) ? { flowRef: id, ref: undefined } : { ref: id, flowRef: undefined })} />
        {target && <button type="button" className="btn ghost sm" onClick={() => openItem(target)}>Open</button>}
      </div>
    </label>
    <Seg value={whileMode ? "while" : "each"} onChange={(v) => onChange({ loopMode: v === "while" ? "while" : "each" })}
      options={[{ v: "each", label: "For each item" }, { v: "while", label: "While a condition holds" }]} />
    {whileMode ? <>
      <label className="f"><span className="vault-lbl">Again while <Tip text={"Checked after each go (it runs at least once) — JavaScript: last — the go's result (status, headers, body, output), output, index (from 0).\n{{item}} in a go is what the go before gave (the first: what came in).\nPages: last.body.next · polling: last.body.status !== 'done'"} /></span>
        <input className="input mono" value={n.whileExpr ?? ""} placeholder="last.body.next" spellCheck={false} onChange={(e) => onChange({ whileExpr: e.target.value || undefined })} />
      </label>
      <label className="f"><span className="vault-lbl">At most (goes)</span><input type="number" className="input" min={1} value={n.maxTimes ?? ""} placeholder="100" onChange={(e) => onChange({ maxTimes: num(e.target.value) })} /></label>
    </> : <>
      <label className="f"><span className="vault-lbl">The list <Tip text={"JavaScript: input — what the step before handed on, last — that step (status, headers, body), bee.steps.<name>. An object goes key by key, as { key, value }."} /></span>
        <input className="input mono" value={n.items ?? ""} placeholder="input — e.g. last.body.data.items" spellCheck={false} onChange={(e) => onChange({ items: e.target.value || undefined })} />
      </label>
      <div className="bq-grid2">
        <label className="f"><span className="vault-lbl">Each item as</span><input className="input mono" value={n.itemAs ?? ""} placeholder="item" spellCheck={false} onChange={(e) => onChange({ itemAs: stepName(e.target.value) || undefined })} /></label>
        <label className="f"><span className="vault-lbl">At once <Tip text="Items run side by side (up to 20); each go then has its own copy of the variables." /></span><input type="number" className="input" min={1} max={20} value={n.parallel ?? ""} placeholder="1" onChange={(e) => onChange({ parallel: num(e.target.value) })} /></label>
      </div>
    </>}
    <label className="bq-check"><input type="checkbox" checked={n.onItemFail === "go"} onChange={(e) => onChange({ onItemFail: e.target.checked ? "go" : undefined })} />Go on when a go fails — else the loop stops there and the step fails</label>
  </>;
}

const FROM: { v: ExtractRule["from"]; label: string; ph: string }[] = [
  { v: "body", label: "Body", ph: "data.token · items[0].id · items[*].id" },
  { v: "header", label: "Header", ph: "x-request-id" },
  { v: "status", label: "Status", ph: "" },
  { v: "input", label: "What came in", ph: "user.id" },
  { v: "value", label: "Text", ph: "Bearer {{token}}" },
  { v: "js", label: "JavaScript", ph: "last.body.items.length" },
];

/** Set variables: each row a {{name}}, where its value comes from, its path — and a regex, env, optional. */
function ExtractRules({ n, onChange }: { n: FlowNode; onChange(p: Partial<FlowNode>): void }) {
  const rules = n.rules ?? [];
  const put = (id: string, p: Partial<ExtractRule>) => onChange({ rules: rules.map((r) => (r.id === id ? { ...r, ...p } : r)) });
  return (
    <div className="f">
      <span className="vault-lbl">Variables <Tip text={"Each is kept as {{name}} for the steps after (env: saved into the environment in use). From the step before — its body (or output), a header, its status — what came in, a text with {{variables}}, or JavaScript (input, last, bee.steps).\nPath: data.items[0].id · items[-1] (the last) · items[*].id (each one's, a list) · $.a['b c']. Regex: its first group (else the match).\nFinding nothing fails the step — unless it's optional."} /></span>
      {rules.map((r) => {
        const from = FROM.find((x) => x.v === r.from) ?? FROM[0];
        return (
          <div key={r.id} className="bq-case">
            <input className="input mono bq-case-s" value={r.name} placeholder="name" spellCheck={false} onChange={(e) => put(r.id, { name: stepName(e.target.value) })} />
            <Select className="bq-case-s" value={r.from} onChange={(v) => put(r.id, { from: v as ExtractRule["from"] })} options={FROM.map((x) => ({ value: x.v, label: x.label }))} />
            {from.ph ? <input className="input mono bq-grow" value={r.path ?? ""} placeholder={from.ph} spellCheck={false} onChange={(e) => put(r.id, { path: e.target.value || undefined })} /> : <span className="bq-grow" />}
            <input className="input mono bq-case-xs" value={r.regex ?? ""} placeholder="regex" title="Optional: a regular expression — its first group (else the match) is kept" spellCheck={false} onChange={(e) => put(r.id, { regex: e.target.value || undefined })} />
            <label className="bq-check" title="Saved into the environment in use — not just for this run"><input type="checkbox" checked={!!r.env} onChange={(e) => put(r.id, { env: e.target.checked || undefined })} />env</label>
            <label className="bq-check" title="Finding nothing doesn't fail the step"><input type="checkbox" checked={!!r.optional} onChange={(e) => put(r.id, { optional: e.target.checked || undefined })} />optional</label>
            <button type="button" className="btn ghost xs icon" title="Remove" onClick={() => onChange({ rules: rules.filter((x) => x.id !== r.id) })}><Icon name="x" size={11} /></button>
          </div>
        );
      })}
      <div className="bq-row"><button type="button" className="btn sm" onClick={() => onChange({ rules: [...rules, { id: newId(), name: "", from: "body" }] })}><Icon name="plus" size={12} />Add variable</button></div>
    </div>
  );
}

const TARGETS: { v: AssertCheck["target"]; label: string; ph: string }[] = [
  { v: "status", label: "Status", ph: "" },
  { v: "body", label: "Body", ph: "data.items[0].id" },
  { v: "header", label: "Header", ph: "content-type" },
  { v: "time", label: "Time (ms)", ph: "" },
  { v: "input", label: "What came in", ph: "user.id" },
  { v: "js", label: "JavaScript", ph: "last.body.items.every((x) => x.price > 0)" },
];
const VALUE_PH: Partial<Record<AssertCheck["op"], string>> = { type: "string · number · integer · boolean · array · object · null", oneOf: '["a", "b"]', matches: "^\\d+$ or /…/i", contains: '"text" or {"key": 1}', length: "3", example: "its name — empty: the first" };

/** An Assert step's checks: a value, an operator, what's expected — each a test; and whether a failed one fails the step. */
function AssertChecks({ n, flow, requests, onChange }: { n: FlowNode; flow: FlowData; requests: BeeItem[]; onChange(p: Partial<FlowNode>): void }) {
  const checks = n.checks ?? [];
  const put = (id: string, p: Partial<AssertCheck>) => onChange({ checks: checks.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  // "matches example" starts on the request the step before sends.
  const before = flow.nodes.find((x) => x.type === "request" && flow.edges.some((e) => e.from === x.id && e.to === n.id))?.ref;
  const pickOp = (c: AssertCheck, op: AssertCheck["op"]) => put(c.id, { op, ...(op === "example" ? { ref: c.ref ?? before, value: "" } : { ref: undefined }) });
  return (
    <div className="f">
      <span className="vault-lbl">Checks <Tip text={`Each is a test of the step before — its status, body (or output), a header, its time — of what came in, or JavaScript (input, last, bee.steps).\nExpected: JSON reads as JSON (200, true, "text", [1, 2]); {{variables}} work. Type: string, number, integer, boolean, array, object, null.\nJSON Schema: type, required, properties, items, enum, minimum, pattern…`} /></span>
      {checks.map((c) => {
        const t = TARGETS.find((x) => x.v === c.target) ?? TARGETS[0], op = ASSERT_OPS.find((o) => o.v === c.op);
        return (
          <Fragment key={c.id}>
            <div className={"bq-case" + (c.off ? " off" : "")}>
              <input type="checkbox" checked={!c.off} title={c.off ? "Off — not checked" : "On"} onChange={(e) => put(c.id, { off: e.target.checked ? undefined : true })} />
              <Select className="bq-case-s" value={c.target} onChange={(v) => put(c.id, { target: v as AssertCheck["target"] })} options={TARGETS.map((x) => ({ value: x.v, label: x.label }))} />
              {t.ph && <input className="input mono bq-grow" value={c.path ?? ""} placeholder={t.ph} spellCheck={false} onChange={(e) => put(c.id, { path: e.target.value || undefined })} />}
              <Select className="bq-case-s" value={c.op} onChange={(v) => pickOp(c, v as AssertCheck["op"])} options={ASSERT_OPS.map((o) => ({ value: o.v, label: o.label }))} />
              {c.op === "example" && <PickField value={c.ref} from={requests} title="Whose example?" placeholder="Pick the request…" onChange={(ref) => put(c.id, { ref })} />}
              {!op?.noValue && c.op !== "schema" && <input className="input mono bq-grow" value={c.value ?? ""} placeholder={VALUE_PH[c.op] ?? "200"} spellCheck={false} onChange={(e) => put(c.id, { value: e.target.value })} />}
              {c.op === "schema" && <span className="faint bq-grow">the JSON Schema below</span>}
              <button type="button" className="btn ghost xs icon" title="Remove this check" onClick={() => onChange({ checks: checks.filter((x) => x.id !== c.id) })}><Icon name="x" size={11} /></button>
            </div>
            {c.op === "schema" && <CodeBox vars lang="json" value={c.value ?? ""} minH={90} onChange={(value) => put(c.id, { value })} placeholder={'{\n  "type": "object",\n  "required": ["id"],\n  "properties": { "id": { "type": "integer" } }\n}'} />}
            {c.op === "example" && <ExampleHint check={c} requests={requests} onPick={(value) => put(c.id, { value })} />}
          </Fragment>
        );
      })}
      <div className="bq-row"><button type="button" className="btn sm" onClick={() => onChange({ checks: [...checks, { id: newId(), target: "body", op: "exists" }] })}><Icon name="plus" size={12} />Add check</button></div>
      <label className="bq-check"><input type="checkbox" checked={!!n.soft} onChange={(e) => onChange({ soft: e.target.checked || undefined })} />Soft — a failed check shows, but the step doesn't fail (the flow goes on)</label>
    </div>
  );
}

/** Under a "matches example" check: the request's examples (a click picks one) and the fields it leaves out. */
function ExampleHint({ check: c, requests, onPick }: { check: AssertCheck; requests: BeeItem[]; onPick(name: string): void }) {
  const it = requests.find((i) => i.id === c.ref);
  if (!it) return null;
  const r = reqOf(it), ex = r.examples ?? [];
  return (
    <div className="hint bq-row">
      {ex.length ? <>Examples: {ex.map((e) => <button key={e.id} type="button" className={"chip sm mono" + ((c.value?.trim() || ex[0].name) === e.name ? " brand" : "")} onClick={() => onPick(e.name)}>{e.name}</button>)}</> : <>“{it.name}” has no example yet — Save as example on its response.</>}
      <span className="faint">· ignores: {r.compareIgnore?.length ? r.compareIgnore.join(", ") : "nothing"} (set in its Compare tab)</span>
    </div>
  );
}

/** A Crypto / JWT step: what it does, to what, with which key — and what it would make right now. */
function CryptoSettings({ n, onChange }: { n: FlowNode; onChange(p: Partial<FlowNode>): void }) {
  const op = n.cryptoOp ?? "hmac";
  const def = CRYPTO_OPS.find((c) => c.v === op) ?? CRYPTO_OPS[0];
  const name = n.saveAs || def.base;
  const [now, setNow] = useState<string>();
  const test = async () => {
    try {
      const miss = new Set<string>(), sc = await scopeNow();
      const data = fill(n.cryptoIn ?? "", sc, miss), key = fill(n.cryptoKey ?? "", sc, miss);
      if (miss.size) throw new Error(`Not defined now: ${[...miss].map((m) => `{{${m}}}`).join(", ")} — a run fills those in`);
      const out = await runCrypto({ op, data, key, algo: n.algorithm, encoding: n.encoding, expSec: n.expSec });
      setNow(typeof out === "string" ? out : JSON.stringify(out, null, 2));
    } catch (e) { setNow(e instanceof Error ? e.message : String(e)); }
  };
  const algos: NonNullable<FlowNode["algorithm"]>[] = op === "jwtSign" ? ["SHA-256", "SHA-512"] : ["SHA-1", "SHA-256", "SHA-512"];
  return <>
    <label className="f"><span className="vault-lbl">Do <Tip text={def.hint} /></span>
      <Select value={op} onChange={(v) => { setNow(undefined); onChange({ cryptoOp: v as CryptoOp }); }} options={CRYPTO_OPS.map((c) => ({ value: c.v, label: c.label }))} />
    </label>
    <div className="f"><span className="vault-lbl">{op === "jwtSign" ? "Payload (JSON)" : op === "jwtDecode" ? "The token" : "Text"} <Tip text={"{{variables}} work — {{input}} is what the step before handed on; empty: that (an object as JSON).\nSigned as written: spaces and line breaks count."} /></span>
      <CodeBox vars lang={op === "jwtSign" ? "json" : "text"} value={n.cryptoIn ?? ""} minH={op === "jwtSign" ? 90 : 50} onChange={(v) => onChange({ cryptoIn: v || undefined })}
        placeholder={op === "hmac" ? "{{timestamp}}.{{input}}" : op === "jwtSign" ? '{ "sub": "{{userId}}", "role": "admin" }' : op === "jwtDecode" ? "{{token}}" : "Empty: what came in"} />
    </div>
    {(op === "hmac" || op === "jwtSign") && (
      <label className="f"><span className="vault-lbl">{op === "jwtSign" ? "Secret" : "Key"} <Tip text="Keep it in the environment as a secret variable ({{webhookSecret}}) — it's masked in the history." /></span>
        <VarInput password value={n.cryptoKey ?? ""} placeholder="{{secret}}" onChange={(v) => onChange({ cryptoKey: v || undefined })} />
      </label>
    )}
    <div className="bq-grid2">
      {(op === "hmac" || op === "hash" || op === "jwtSign") && (
        <label className="f"><span className="vault-lbl">Algorithm</span>
          <Select value={op === "jwtSign" && n.algorithm === "SHA-1" ? "SHA-256" : n.algorithm ?? "SHA-256"} onChange={(v) => onChange({ algorithm: v as FlowNode["algorithm"] })}
            options={algos.map((a) => ({ value: a, label: op === "jwtSign" ? (a === "SHA-512" ? "HS512" : "HS256") : a }))} />
        </label>
      )}
      {(op === "hmac" || op === "hash" || op === "base64") && (
        <label className="f"><span className="vault-lbl">As</span>
          <Select value={n.encoding ?? (op === "base64" ? "base64" : "hex")} onChange={(v) => onChange({ encoding: v as FlowNode["encoding"] })} options={[
            ...(op !== "base64" ? [{ value: "hex", label: "Hex" }] : []),
            { value: "base64", label: "Base64" },
            { value: "base64url", label: "Base64 URL" },
          ]} />
        </label>
      )}
      {op === "jwtSign" && (
        <label className="f"><span className="vault-lbl">Expires in (s) <Tip text="Sets exp in the payload (iat is always set); empty: no exp" /></span>
          <input type="number" className="input" min={1} value={n.expSec ?? ""} placeholder="3600" onChange={(e) => onChange({ expSec: Number(e.target.value) > 0 ? Math.round(Number(e.target.value)) : undefined })} />
        </label>
      )}
      <label className="f"><span className="vault-lbl">Keep it as</span><input className="input mono" value={n.saveAs ?? ""} placeholder={def.base} spellCheck={false} onChange={(e) => onChange({ saveAs: stepName(e.target.value) || undefined })} /></label>
    </div>
    {op === "jwtDecode" && <div className="hint">Its signature isn't checked. Then: <span className="mono">{`{{${name}.payload.sub}}`}</span>, <span className="mono">{`{{${name}.expiresIn}}`}</span> (seconds left), <span className="mono">{`{{${name}.expired}}`}</span>.</div>}
    <div className="bq-row">
      <button type="button" className="btn sm" onClick={() => void test()}><Icon name="key" size={12} />Try it now</button>
      <span className="faint">with the environment in use</span>
    </div>
    {now !== undefined && <pre className="bq-pre mono">{now}</pre>}
  </>;
}

/** A request step tried again: on no answer, 429 or 5xx — and, polling, until a condition holds. */
function RetrySettings({ n, onChange }: { n: FlowNode; onChange(p: Partial<FlowNode>): void }) {
  const r = n.retry;
  const set = (p: Partial<RetryCfg>) => onChange({ retry: { ...r, ...p } });
  const num = (v: string) => (v === "" ? undefined : Math.max(0, Number(v) || 0));
  return (
    <div className="f bq-whenrun">
      <label className="bq-check"><input type="checkbox" checked={!!r} onChange={(e) => onChange({ retry: e.target.checked ? { times: 3, delayMs: 1000 } : undefined })} />Try again <Tip text={"On no answer, a 429 or a 5xx (a Retry-After header sets the wait) — and, polling, until a condition holds: last.body.status === 'done'.\nEach try is one go of the step (its “run a request or flow when…” included); Last run lists them."} /></label>
      {r && <>
        <div className="bq-grid2">
          <label className="f"><span className="vault-lbl">Up to (more tries)</span><input type="number" className="input" min={1} max={100} value={r.times ?? ""} placeholder="3" onChange={(e) => set({ times: num(e.target.value) })} /></label>
          <label className="f"><span className="vault-lbl">Wait between (ms)</span><input type="number" className="input" min={0} value={r.delayMs ?? ""} placeholder="1000" onChange={(e) => set({ delayMs: num(e.target.value) })} /></label>
        </div>
        <label className="bq-check"><input type="checkbox" checked={(r.backoff ?? 1) > 1} onChange={(e) => set({ backoff: e.target.checked ? 2 : undefined })} />Wait twice as long each time (backoff)</label>
        <label className="bq-check"><input type="checkbox" checked={r.onError !== false} onChange={(e) => set({ onError: e.target.checked ? undefined : false })} />On no answer, 429 or 5xx</label>
        <label className="f"><span className="vault-lbl">Until <Tip text="Polling: tried again while this is false — last is this step (status, headers, body). Still false after the last try: the step fails. Empty: only on errors." /></span>
          <input className="input mono" value={r.until ?? ""} placeholder='last.body.status === "done"' spellCheck={false} onChange={(e) => set({ until: e.target.value || undefined })} />
        </label>
      </>}
    </div>
  );
}

/** A flow drawn small, to look at (a flow step's flow, what ⚡ runs) — not edited here. size: the box it's drawn in (px),
 *  so its text stays readable however big the flow is: its name, and its kind (and status, once it ran). */
function MiniFlow({ f, runs, big, size }: { f: FlowData; runs?: Record<string, StepRun>; big?: boolean; size?: { w: number; h: number } }) {
  // The size it's drawn at, measured (resizing the step measures it again); size is only the first guess.
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ w: number; h: number }>();
  const has = f.nodes.length > 0;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { const r = e.contentRect; if (r.width && r.height) setBox({ w: r.width, h: r.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [has]);
  if (!has) return <div className={"bq-mini empty" + (big ? " big" : "")}>No steps yet</div>;
  const x0 = Math.min(...f.nodes.map((n) => n.x)) - 20, y0 = Math.min(...f.nodes.map((n) => n.y)) - 20;
  const x1 = Math.max(...f.nodes.map((n) => n.x + wOf(n))) + 20, y1 = Math.max(...f.nodes.map((n) => n.y + hOf(n))) + 20;
  const at = (id: string) => f.nodes.find((x) => x.id === id);
  // Screen px per flow unit: text, lines and corners are sized in px — text no bigger than its step leaves room for.
  const pw = Math.max(40, box?.w ?? size?.w ?? (big ? 640 : 280)), ph = Math.max(30, box?.h ?? size?.h ?? (big ? 180 : 110));
  const k = Math.min(pw / (x1 - x0), ph / (y1 - y0));
  return (
    <svg ref={ref} className={"bq-mini" + (big ? " big" : "")} viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} preserveAspectRatio="xMidYMid meet">
      {f.edges.map((e) => {
        const a = at(e.from), b = at(e.to);
        if (!a || !b) return null;
        const g = edgeGeo(a, b, e.port);
        return <g key={ek(e)} className="bq-mini-edge"><path d={g.d} style={{ strokeWidth: 1.2 / k }} /><path className="head" d={headPath(g)} /></g>;
      })}
      {f.nodes.map((n) => {
        const s = runs?.[n.id];
        const nw = wOf(n) * k, nh = hOf(n) * k; // the step on screen, px
        const fpx = Math.min(11, nh * 0.34, nw / 5), pad = Math.min(7, nw * 0.08);
        const fs = fpx / k, fs2 = (fpx * 0.86) / k;
        const chars = Math.max(3, Math.floor((nw - 2 * pad) / (fpx * 0.58)));
        const cut = (t: string) => (t.length > chars ? t.slice(0, chars - 1) + "…" : t);
        const kind = (n.type === "request" ? "request" : kindOf(n.type)?.label.toLowerCase() ?? n.type) + (s?.res?.status ? ` · ${s.res.status}` : "");
        const two = nh >= fpx * 3.4, mid = n.y + hOf(n) / 2;
        return (
          <g key={n.id} className={"bq-mini-node t-" + n.type + (s ? " s-" + s.state : "")}>
            <title>{n.name + (s?.error ? " — " + s.error : "")}</title>
            <rect x={n.x} y={n.y} width={wOf(n)} height={hOf(n)} rx={Math.min(6, nh / 4) / k} style={{ strokeWidth: (s ? 2 : 1) / k }} />
            {fpx >= 6 && <text x={n.x + pad / k} y={two ? mid - fs * 0.15 : mid + fs * 0.35} style={{ fontSize: fs }}>{cut(n.name)}</text>}
            {fpx >= 6 && two && <text className="sub" x={n.x + pad / k} y={mid + fs2 * 1.15} style={{ fontSize: fs2 }}>{cut(kind)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** A branch's ways: a name and a condition each, checked top to bottom; "otherwise" when none is true. */
function BranchWays({ cases, onChange }: { cases: BranchCase[]; onChange(cases: BranchCase[]): void }) {
  const put = (id: string, p: Partial<BranchCase>) => onChange(cases.map((c) => (c.id === id ? { ...c, ...p } : c)));
  return (
    <div className="f">
      <span className="vault-lbl">Ways <Tip text={"Checked top to bottom, the first true one is taken.\nIn a condition: last — the step before (status, headers, body), input — what it handed on, bee.steps.<name> — any earlier step."} /></span>
      {cases.map((c, i) => (
        <div key={c.id} className="bq-case">
          <input className="input bq-case-l" value={c.label} placeholder={`way ${i + 1}`} spellCheck={false} onChange={(e) => put(c.id, { label: e.target.value })} />
          <input className="input mono bq-grow" value={c.when} placeholder="last.status === 200" spellCheck={false} onChange={(e) => put(c.id, { when: e.target.value })} />
          <button type="button" className="btn ghost xs icon" title="Remove this way (its arrows go too)" onClick={() => onChange(cases.filter((x) => x.id !== c.id))}><Icon name="x" size={11} /></button>
        </div>
      ))}
      <div className="bq-case"><span className="bq-case-l faint">otherwise</span><span className="faint bq-grow">when none of the above is true</span></div>
      <div className="bq-row">
        <button type="button" className="btn sm" onClick={() => onChange([...cases, { id: newId(), label: "", when: "" }])}><Icon name="plus" size={12} />Add way</button>
      </div>
    </div>
  );
}

/** The flow's runs this session, newest first (all of them, in memory only): one picked shows its steps; Clear forgets them. */
function RecentRuns({ hist, past, onPickRun, onClear, onClose }: { hist?: PastRun[]; past?: string; onPickRun(id?: string): void; onClear(): void; onClose(): void }) {
  return (
    <div className="bq-insp-in">
      <div className="bq-insp-bar">
        <span className="bq-sub">Recent runs{hist?.length ? <span className="faint"> · {hist.length}</span> : null}</span>
        <span className="bq-row">
          {!!hist?.length && <button type="button" className="btn ghost xs" title="Forget these runs" onClick={onClear}>Clear</button>}
          <button type="button" className="btn ghost xs icon" title="Close the panel" onClick={onClose}><Icon name="x" size={11} /></button>
        </span>
      </div>
      {hist?.length ? (
        <div>
          {hist.map((h) => (
            <div key={h.id} className={"bq-steprow" + (h.id === past ? " on" : "")} title={h.id === past ? "Back to the latest run" : "Show this run's steps"} onClick={() => onPickRun(h.id === past ? undefined : h.id)}>
              <StateDot state={h.state} /><b className="ellipsis bq-grow">{h.title}</b>
              <span className="faint mono">{clock(h.at)}</span>
            </div>
          ))}
        </div>
      ) : <div className="hint" title="Each run (and each row of a run with data) shows here until the app quits">No runs yet</div>}
    </div>
  );
}

const HOW_A_FLOW_RUNS = [
  "Steps run along the arrows: each after every step with an arrow into it.",
  "{{steps.login.body.token}} in a request · bee.steps.login.body in a script.",
  "A script step gets the step before as bee.input; what it returns is handed on.",
  "Branch: one way by the response (last.status === 401).",
  "Flow: runs another saved flow · Visualize: shows what came in · Alert: a pop-up that can block the run.",
  "TOTP: a 2FA code as {{otp}} for the next request.",
  "Loop: a flow or request once per item ({{item}}, {{index}}) — or again while a condition holds.",
  "Set variables: values from the response as {{variables}}, by a path (data.items[0].id) · Assert: checks, no script.",
  "Crypto / JWT: an HMAC signature, a hash, Base64, a JWT → {{variable}}.",
  "A request step can try again: on 429 / 5xx, or until a condition holds (polling).",
  "Run a request or flow when…: e.g. sign in again, then the step again.",
  "bee.vars.set() lasts for the run; bee.env.set() saves into the environment.",
  "A step that fails or whose “Run only if” is false skips the steps that only follow it.",
].join("\n");

/** The steps of the run shown (the latest, or one picked in Recent runs) — one picked shows its result — and how a flow runs. */
function FlowSteps({ order, runs, focus, hist, past, onPick }: { order: FlowNode[]; runs?: Record<string, StepRun>; focus?: string; hist?: PastRun[]; past?: string; onPick(id: string): void }) {
  const ran = !!runs && Object.keys(runs).length > 0;
  const total = runs ? Object.values(runs).reduce((a, s) => a + (s.ms ?? 0), 0) : 0; // its steps run one after another
  const picked = hist?.find((h) => h.id === past);
  return (
    <div className="bq-insp-in">
      {!ran && <><div className="bq-sub">Steps</div><div className="hint">No run yet</div></>}
      {runs && Object.keys(runs).length > 0 && <>
        <div className="bq-sub">{picked ? `Steps · ${picked.title}` : "Steps"}{total > 0 && <span className="faint mono"> · {fmtMs(total)}</span>}</div>
        <div>
          {order.filter((n) => runs[n.id]).map((n) => {
            const s = runs[n.id];
            return (
              <Fragment key={n.id}>
              <div className={"bq-steprow" + (n.id === focus ? " on" : "")} onClick={() => onPick(n.id)}>
                <StateDot state={s.state} />{s.req ? <MethodBadge method={s.req.grpc ? "gRPC" : s.req.stream?.kind === "ws" ? "WS" : s.req.method} /> : <span className={"bq-ico bq-stepicon t-" + n.type} title={n.type === "request" ? "Request" : "Tool"}><Icon name={ICON[n.type]} size={11} stroke={2} /></span>}<b className="mono">{n.name}</b>
                <span className="faint ellipsis bq-grow" title={s.why ? "Because " + s.why : s.error}>{s.error ?? (n.type === "branch" && s.route ? `→ ${waysOf(n).find((w) => w.id === s.route)?.label ?? s.route}${s.why ? " · " + s.why : ""}` : s.res ? `${s.res.status} ${s.res.statusText ?? ""}` : "")}</span>
                <span className="faint mono">{fmtMs(s.ms)}</span>
              </div>
              {s.chain?.map((c, i) => (
                <div key={i} className={"bq-steprow sub" + (`${n.id}#${i}` === focus ? " on" : "")} onClick={() => onPick(`${n.id}#${i}`)}>
                  <span className="faint">↳</span><StateDot state={c.state} />{c.req ? <MethodBadge method={c.req.grpc ? "gRPC" : c.req.stream?.kind === "ws" ? "WS" : c.req.method} /> : <span className={"bq-ico bq-stepicon small " + (c.sub ? "t-flow" : "t-script")} title={c.sub ? "Flow" : "Tool"}><Icon name={c.sub ? "route" : "nodeTransform"} size={10} stroke={2} /></span>}<span className="mono ellipsis">{c.name}</span>
                  <span className="faint ellipsis bq-grow">{c.error ?? (c.res ? `${c.res.status} ${c.res.statusText ?? ""}` : "")}</span>
                  <span className="faint mono">{fmtMs(c.ms)}</span>
                </div>
              ))}
              </Fragment>
            );
          })}
        </div>
      </>}
      <div className="hint"><Tip text={HOW_A_FLOW_RUNS}>How a flow runs</Tip></div>
    </div>
  );
}
