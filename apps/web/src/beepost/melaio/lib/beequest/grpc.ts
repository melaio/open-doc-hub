import type { BeeGRPCDiscovery, BeeGRPCMethod, BeeSendReq } from "../types";

export function grpcMethod(raw = "") {
  const path = raw.trim().replace(/^\//, "");
  const match = /^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\/([A-Za-z_]\w*)$/.exec(path);
  return match ? { path, service: match[1], name: match[2] } : undefined;
}

export const grpcMethodReady = (raw = "") => !!grpcMethod(raw) || /\{\{[^{}]+\}\}/.test(raw);
export const grpcMethodKind = (m: BeeGRPCMethod) => m.clientStreaming ? m.serverStreaming ? "Bidirectional" : "Client stream" : m.serverStreaming ? "Server stream" : "Unary";

type Discover = (req: BeeSendReq, service: string, signal?: AbortSignal) => Promise<BeeGRPCDiscovery>;

/** Load the methods too: listing services alone does not produce a callable RPC. */
export async function grpcCatalog(
  req: BeeSendReq,
  currentMethod: string,
  discover: Discover,
  signal: AbortSignal,
  onServices: (services: string[], service: string) => void,
  preferredService = "",
) {
  const check = () => { if (signal.aborted) throw new DOMException("Discovery cancelled", "AbortError"); };
  check();
  const { services } = await discover(req, "", signal);
  check();
  const previous = grpcMethod(currentMethod)?.service ?? preferredService;
  const service = previous && services.includes(previous) ? previous
    : services.find((s) => !/^grpc\.reflection\.v1(?:alpha)?\.ServerReflection$/.test(s)) ?? services[0] ?? "";
  onServices(services, service);
  check();
  if (!service) return { services, service, methods: [] as BeeGRPCMethod[] };
  const { methods } = await discover(req, service, signal);
  check();
  return { services, service, methods };
}
