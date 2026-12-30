// A flow as a file: its steps and the requests they send, so it can be shared
// and imported elsewhere — where the requests that aren't there yet are made.
// The environment in use can go along (its variables and profiles, values included).
import type { BeeItem } from "../types";
import { envOf, flowOf, reqOf, type EnvData, type FlowData, type ReqData } from "./model";

export const FLOW_FILE = "beepost.flow";
/** flow files saved before the rename (Beegirl, then Beequest), still imported as they are */
export const FLOW_FILE_WAS = ["beegirl.flow", "beequest.flow"] as const;
export interface FlowFile {
  format: typeof FLOW_FILE | (typeof FLOW_FILE_WAS)[number]; version: 1; name: string; flow: FlowData;
  requests: { id: string; name: string; data: ReqData }[];
  /** the flows its flow steps run (and theirs) */
  flows?: { id: string; name: string; flow: FlowData }[];
  /** an environment: its variables and profiles (not a Vault link — those values stay in the Keychain) */
  env?: { name: string; data: Pick<EnvData, "vars" | "profiles"> };
}

export function flowFile(flow: BeeItem, items: BeeItem[], env?: BeeItem): FlowFile {
  const f = flowOf(flow);
  const subs: BeeItem[] = [], refs = new Set<string>(), todo = [f];
  while (todo.length) {
    for (const n of todo.pop()!.nodes) {
      if (n.ref) refs.add(n.ref);
      const s = n.flowRef && n.flowRef !== flow.id && !subs.some((x) => x.id === n.flowRef) ? items.find((i) => i.id === n.flowRef && i.kind === "flow") : undefined;
      if (s) { subs.push(s); todo.push(flowOf(s)); }
    }
  }
  const requests = items.filter((i) => i.kind === "request" && refs.has(i.id)).map((i) => ({ id: i.id, name: i.name, data: reqOf(i) }));
  const e = env ? envOf(env) : undefined;
  return {
    format: FLOW_FILE, version: 1, name: flow.name, flow: f, requests, flows: subs.map((s) => ({ id: s.id, name: s.name, flow: flowOf(s) })),
    ...(env && e ? { env: { name: env.name, data: { vars: e.vars, profiles: e.profiles ?? [] } } } : {}),
  };
}

export const isFlowFile = (j: unknown): j is FlowFile =>
  !!j && typeof j === "object" && ((j as FlowFile).format === FLOW_FILE || (FLOW_FILE_WAS as readonly unknown[]).includes((j as FlowFile).format)) && !!(j as FlowFile).flow && typeof (j as FlowFile).flow === "object";

/** Each request of the file: the one here it is (the same id, else the same name, method and URL) — unset: to be made. */
export function matchRequests(file: FlowFile, items: BeeItem[]): Map<string, string | undefined> {
  const reqs = items.filter((i) => i.kind === "request");
  return new Map((file.requests ?? []).map((r) => {
    const same = reqs.find((i) => i.id === r.id)
      ?? reqs.find((i) => { const d = reqOf(i); return i.name === r.name && d.method === r.data?.method && d.url === r.data?.url; });
    return [r.id, same?.id];
  }));
}

/** "Sign in → orders" as a file name. */
export const flowFileName = (name: string) => (name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "flow") + ".beeflow.json";
