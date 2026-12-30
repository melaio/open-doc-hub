// The parts of the runner's data model (packages/runner/src/model.ts, types.ts) the web UI shows, as types and
// normalisers of its own: the runner is Node-only (isolated-vm, undici) and stays out of the browser bundle.
import type { BeeHeader, KV, NotebookFile } from "@beepost-hub/format";

export interface ReqBody { mode: string; text: string; form: KV[]; [key: string]: unknown }
export interface ReqData {
  method: string;
  url: string;
  params: KV[];
  headers: KV[];
  body: ReqBody;
  auth: Record<string, unknown>;
  pre: string;
  post: string;
  [key: string]: unknown;
}
export interface FlowNode { id: string; type: string; name: string; x?: number; y?: number; ref?: string; req?: Partial<ReqData>; ms?: number; [key: string]: unknown }
export interface FlowEdge { from: string; to: string; port?: string }
export interface FlowData { nodes: FlowNode[]; edges: FlowEdge[]; [key: string]: unknown }
export interface EnvProfileData { id: string; name: string; vars: KV[]; [key: string]: unknown }
export interface EnvData { vars: KV[]; profiles?: EnvProfileData[]; [key: string]: unknown }

export interface TestResult { name: string; ok: boolean; error?: string }
export interface StepRun {
  id: string;
  name: string;
  state: "running" | "ok" | "failed" | "skipped";
  req?: { method: string; url: string; headers?: BeeHeader[]; body?: string };
  res?: { status: number; statusText?: string; headers: BeeHeader[]; body: string; base64?: boolean; size: number; timeMs: number; error?: string };
  tests: TestResult[];
  logs: string[];
  error?: string;
  ms?: number;
}
/** API-RUN-START's answer: every step, secret values masked (US-H1.5/AC7). */
export interface RunResult { kind: "request" | "flow"; id: string; name: string; state: "ok" | "failed"; error?: string; ms: number; steps: StepRun[] }

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** The notebook's beepost cell data. */
export const beepostData = (nb: NotebookFile): Record<string, unknown> => obj(nb.cells.find((c) => c.kind === "beepost")?.data);

/** A request's data with the runner's defaults (its reqOf); keys the form doesn't know are kept. */
export function reqOf(d: Record<string, unknown>): ReqData {
  const body = obj(d.body);
  return {
    ...d,
    method: text(d.method, "GET"),
    url: text(d.url),
    params: list<KV>(d.params),
    headers: list<KV>(d.headers),
    body: { ...body, mode: text(body.mode, "none"), text: text(body.text), form: list<KV>(body.form) },
    auth: { type: "none", ...obj(d.auth) },
    pre: text(d.pre),
    post: text(d.post),
  };
}

export const flowOf = (d: Record<string, unknown>): FlowData => ({ ...d, nodes: list<FlowNode>(d.nodes), edges: list<FlowEdge>(d.edges) });

export const envOf = (d: Record<string, unknown>): EnvData => ({
  ...d,
  vars: list<KV>(d.vars),
  ...(Array.isArray(d.profiles) ? { profiles: list<EnvProfileData>(d.profiles).map((p) => ({ ...p, vars: list<KV>(p.vars) })) } : {}),
});

/** The steps in the order the runner runs them (its flowOrder): from the steps nothing leads to, as the canvas reads. */
export function flowOrder(f: FlowData): FlowNode[] {
  const indeg = new Map(f.nodes.map((n) => [n.id, 0]));
  for (const e of f.edges) if (indeg.has(e.from) && indeg.has(e.to)) indeg.set(e.to, indeg.get(e.to)! + 1);
  const ready = f.nodes.filter((n) => indeg.get(n.id) === 0);
  const out: FlowNode[] = [];
  while (ready.length) {
    ready.sort((a, b) => (a.x ?? 0) - (b.x ?? 0) || (a.y ?? 0) - (b.y ?? 0));
    const n = ready.shift()!;
    out.push(n);
    for (const e of f.edges) {
      if (e.from !== n.id || !indeg.has(e.to)) continue;
      const d = indeg.get(e.to)! - 1;
      indeg.set(e.to, d);
      if (d === 0) ready.push(f.nodes.find((x) => x.id === e.to)!);
    }
  }
  // A loop: the runner refuses it; the form still lists every step.
  return out.length < f.nodes.length ? [...out, ...f.nodes.filter((n) => !out.includes(n))] : out;
}
