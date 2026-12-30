import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { api, errMsg, isCancelled } from "../../lib/ipc";
import type { BeeGRPCMethod, BeeSendReq } from "../../lib/types";
import { toSend, type ReqData } from "../../lib/beequest/model";
import { grpcCatalog, grpcMethod, grpcMethodKind } from "../../lib/beequest/grpc";
import { scopeNow, useBee } from "../../store/beequest";
import { VarInput } from "./parts";
import { SearchSelect } from "./Profiles";

type Loaded<T> = { stamp: object; value: T };

export function GrpcBrowser({ request, onPick, disabled }: { request: ReqData; onPick(method: string): void; disabled?: boolean }) {
  const envId = useBee((s) => s.envId);
  const env = useBee((s) => s.items.find((i) => i.kind === "env" && i.id === s.envId));
  const profiles = useBee((s) => s.profileOf);
  const vars = useBee((s) => s.vars);
  const local = request.grpc?.source === "proto" || (request.grpc?.source !== "reflection" && Object.keys(request.grpc?.protoFiles ?? {}).length > 0);
  const key = JSON.stringify(local
    ? { source: "proto", files: request.grpc?.protoFiles, timeout: request.timeoutMs }
    : { source: "reflection", url: request.url, headers: request.headers, auth: request.auth, timeout: request.timeoutMs, insecure: request.insecure });
  const environmentKey = JSON.stringify(env?.data);
  const profile = envId ? profiles[envId] : undefined;
  const variablesKey = useMemo(() => { try { return JSON.stringify(vars); } catch { return vars; } }, [vars]);
  // Reloading equal environment/session data must not erase the method picker.
  const stamp = useMemo(() => ({}), [key, envId, environmentKey, profile, variablesKey]);
  const currentStamp = useRef(stamp);
  currentStamp.current = stamp;
  const latest = useRef({ method: request.grpc?.method ?? "", onPick });
  latest.current = { method: request.grpc?.method ?? "", onPick };
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const [services, setServices] = useState<Loaded<string[]>>();
  const [methods, setMethods] = useState<Loaded<BeeGRPCMethod[]>>();
  const [error, setError] = useState<Loaded<string>>();
  const [service, setService] = useState("");
  const [phase, setPhase] = useState<"" | "services" | "methods">("");
  const [query, setQuery] = useState("");
  const busy = phase !== "";

  useEffect(() => {
    sequence.current++;
    controller.current?.abort();
    controller.current = null;
    setServices(undefined);
    setMethods(undefined);
    setError(undefined);
    setService("");
    setQuery("");
    setPhase("");
    return () => { sequence.current++; controller.current?.abort(); };
  }, [stamp]);

  const discover = async (name: string) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const own = ++sequence.current;
    const fresh = () => own === sequence.current && currentStamp.current === stamp && !abort.signal.aborted;
    const selectService = (next: string) => {
      setService(next);
      if (next && grpcMethod(latest.current.method)?.service !== next) latest.current.onPick("");
    };
    setPhase(name ? "methods" : "services");
    setError(undefined);
    setMethods(undefined);
    setQuery("");
    if (name) selectService(name);
    else setServices(undefined);
    try {
      let q: BeeSendReq;
      if (local) {
        if (!Object.keys(request.grpc?.protoFiles ?? {}).length) throw new Error("Import a .proto file first.");
        q = { method: "POST", url: "", timeoutMs: request.timeoutMs, grpc: { method: "", protoFiles: request.grpc?.protoFiles } };
      } else {
        const scope = await scopeNow();
        if (!fresh()) return;
        q = toSend({ ...request, body: { mode: "none", text: "", form: [] } }, scope);
      }
      if (name) {
        const found = await api.beeGRPCDiscover(q, name, abort.signal);
        if (fresh()) setMethods({ stamp, value: found.methods });
      } else {
        const found = await grpcCatalog(q, latest.current.method, api.beeGRPCDiscover, abort.signal, (list, next) => {
          if (!fresh()) return;
          setServices({ stamp, value: list });
          selectService(next);
          setPhase("methods");
        }, service);
        if (fresh()) setMethods({ stamp, value: found.methods });
      }
    } catch (e) {
      if (fresh() && !isCancelled(e)) setError({ stamp, value: errMsg(e) });
    } finally {
      if (fresh()) setPhase("");
    }
  };
  const stop = () => {
    sequence.current++;
    controller.current?.abort();
    controller.current = null;
    setPhase("");
  };
  const serviceList = services?.stamp === stamp ? services.value : undefined;
  const methodList = methods?.stamp === stamp ? methods.value : undefined;
  const path = grpcMethod(request.grpc?.method)?.path;
  const selected = methodList?.find((m) => m.method === path);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = methodList?.filter((m) => words.every((w) => (m.method + " " + m.input + " " + m.output + " " + grpcMethodKind(m)).toLowerCase().includes(w)));
  const canDiscover = local ? !!Object.keys(request.grpc?.protoFiles ?? {}).length : !!request.url.trim();

  return (
    <div className="bq-grpc-browser" aria-busy={busy}>
      <div className="bq-grpc-browser-head">
        <label className="f bq-grow"><span className="vault-lbl">Service</span>
          <SearchSelect value={service} options={[{ v: "", label: phase === "services" ? "Loading services…" : "Choose a service…" }, ...(serviceList ?? []).map((name) => ({ v: name, label: name }))]} title="Choose a gRPC service" className="mono" disabled={disabled || !serviceList?.length}
            onChange={(name) => { if (name) void discover(name); else { stop(); setService(""); setMethods(undefined); onPick(""); } }} />
        </label>
        <button type="button" className={"btn sm" + (serviceList ? "" : " primary")} disabled={disabled || busy || !canDiscover} onClick={() => void discover("")} title={canDiscover ? "Load services and their methods" : local ? "Import a .proto file first" : "Enter a server address first"}>
          <Icon name={serviceList ? "refresh" : "search"} size={12} />{serviceList ? "Refresh" : "Load services"}
        </button>
        {busy && <button type="button" className="btn ghost sm" onClick={stop}>Cancel</button>}
      </div>
      {error?.stamp === stamp && <div className="bq-grpc-error" role="alert">{error.value}</div>}
      <div className="bq-grpc-methods">
        <div className="bq-grpc-listbar"><b>Methods</b><span className="faint">{methodList?.length ?? "—"}</span>
          <input type="search" className="input" aria-label="Filter gRPC methods" value={query} placeholder="Filter methods…" disabled={!methodList?.length} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="bq-grpc-method-list" aria-label="gRPC methods">
          {busy ? <div className="bq-grpc-empty" role="status"><span className="spinner xs" />{phase === "services" ? "Reading services…" : "Loading methods…"}</div>
            : shown?.length ? shown.map((m) => (
              <button key={m.method} type="button" className={"bq-grpc-method" + (selected?.method === m.method ? " on" : "")} aria-pressed={selected?.method === m.method} disabled={disabled} onClick={() => latest.current.onPick(m.method)} title={m.method}>
                <Icon name={selected?.method === m.method ? "check" : "send"} size={12} />
                <span className="mono ellipsis bq-grow">{m.method.slice(m.method.indexOf("/") + 1)}</span>
                <span className={"bq-grpc-kind" + (m.clientStreaming || m.serverStreaming ? " streaming" : "")}>{grpcMethodKind(m)}</span>
              </button>
            )) : <div className="bq-grpc-empty">{methodList?.length ? "No methods match your search." : serviceList?.length === 0 ? "No services found." : methodList ? "This service has no methods." : local ? "Import your schema above, then load services." : "Load services to choose a method."}</div>}
        </div>
      </div>
      {selected && <div className="bq-grpc-signature"><span><b>Input</b><code>{selected.input}</code></span><span><b>Output</b><code>{selected.output}</code></span></div>}
      <details className="bq-grpc-advanced">
        <summary>{path ? <span className="mono">{path}</span> : "Enter a method manually"}</summary>
        <div className="bq-grpc-advanced-body"><VarInput value={request.grpc?.method ?? ""} placeholder="package.Service/Method or {{rpcMethod}}" onChange={(method) => { stop(); onPick(method); }} /></div>
      </details>
    </div>
  );
}
