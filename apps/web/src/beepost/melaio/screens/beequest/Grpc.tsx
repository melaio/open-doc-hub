import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { Select } from "../../components/Select";
import { Seg } from "../../components/ui";
import type { ReqData } from "../../lib/beequest/model";
import { useApp } from "../../store/app";
import { CodeBox } from "./CodeBox";
import { GrpcBrowser } from "./GrpcBrowser";
import { Tip } from "./parts";

type Config = NonNullable<ReqData["grpc"]>;
const MAX_FILES = 256;
const MAX_BYTES = 20 << 20;
const validName = (name: string) => name.endsWith(".proto") && !name.includes("\\") && name.split("/").every((p) => p && p !== "." && p !== "..");

export function GrpcConfig({ request, value, onChange }: { request: ReqData; value: Config; onChange(value: Config): void }) {
  const [picked, setPicked] = useState("");
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const epoch = useRef(0);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => () => { epoch.current++; }, []);
  const files = value.protoFiles ?? {};
  const names = Object.keys(files).sort();
  const active = names.includes(picked) ? picked : names[0] ?? "";
  const source = value.source ?? (names.length ? "proto" : "reflection");
  const put = (p: Partial<Config>) => onChange({ ...value, ...p });

  const load = async (selected: File[]) => {
    if (!selected.length) return;
    const own = ++epoch.current;
    setLoading(true);
    try {
      if (selected.length > MAX_FILES || selected.reduce((n, f) => n + f.size, 0) > MAX_BYTES) throw new Error("Choose at most 256 proto files, up to 20 MB in total.");
      const entries = await Promise.all(selected.map(async (f): Promise<[string, string]> => [f.name, await f.text()]));
      if (own !== epoch.current) return;
      const current = latest.current;
      const next = { ...current.value.protoFiles };
      for (const [name, text] of entries) {
        if (!validName(name)) throw new Error(`Invalid proto filename: ${name}`);
        if (Object.hasOwn(next, name)) throw new Error(`${name} is already loaded. Rename or remove it before importing another file with that name.`);
        next[name] = text;
      }
      const encoder = new TextEncoder();
      const size = Object.entries(next).reduce((n, [name, text]) => n + encoder.encode(name).length + encoder.encode(text).length, 0);
      if (Object.keys(next).length > MAX_FILES || size > MAX_BYTES) throw new Error("The proto bundle exceeds 256 files or 20 MB.");
      current.onChange({ ...current.value, source: "proto", protoFiles: next });
      setPicked(entries[0][0]);
    } catch (e) {
      if (own === epoch.current) useApp.getState().fail(e);
    } finally {
      if (own === epoch.current) setLoading(false);
    }
  };

  const add = () => {
    let name = "request.proto";
    for (let i = 2; Object.hasOwn(files, name); i++) name = `request${i}.proto`;
    put({ source: "proto", protoFiles: { ...files, [name]: 'syntax = "proto3";\n' } });
    setPicked(name);
  };
  const rename = (field: HTMLInputElement) => {
    const name = field.value.trim();
    field.value = active;
    if (name === active) return;
    if (!validName(name)) { useApp.getState().fail("Use an import-relative .proto path, such as common/types.proto."); return; }
    if (Object.hasOwn(files, name)) { useApp.getState().fail(`${name} is already loaded.`); return; }
    put({ protoFiles: Object.fromEntries(Object.entries(files).map(([key, text]) => [key === active ? name : key, text])) });
    setPicked(name);
  };
  const remove = () => {
    const next = { ...files };
    delete next[active];
    put({ protoFiles: next });
  };

  return (
    <div className="bq-grpc">
      <div className="bq-grpc-source">
        <b>Schema</b>
        <fieldset className="bq-grpc-source-switch" disabled={loading}>
          <Seg value={source} options={[{ v: "reflection", label: "Server reflection" }, { v: "proto", label: "Proto files" }]} onChange={(source) => put({ source })} />
        </fieldset>
      </div>
      {source === "proto" && <div className="bq-grpc-files">
        <input ref={input} type="file" accept=".proto" multiple hidden disabled={loading} onChange={(e) => { const selected = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ""; void load(selected); }} />
        <div className="bq-row">
          <button type="button" className="btn sm" disabled={loading} onClick={() => input.current?.click()}><Icon name="file" size={12} />{loading ? "Importing…" : "Import .proto…"}</button>
          <button type="button" className="btn ghost sm" disabled={loading || names.length >= MAX_FILES} onClick={add}>New file</button>
          <span className="spacer" /><span className="faint">{names.length} {names.length === 1 ? "file" : "files"}</span>
        </div>
        {active ? <>
          <div className="bq-row">
            <Select className="mono bq-grow" ariaLabel="Imported proto file" value={active} onChange={setPicked} options={names.map((name) => ({ value: name, label: name }))} />
            <button type="button" className="btn ghost" disabled={loading} onClick={remove}>Remove</button>
          </div>
          <details className="bq-grpc-advanced">
            <summary>Edit path and source</summary>
            <div className="bq-grpc-advanced-body">
              <input key={active} className="input mono" aria-label="Proto import path" defaultValue={active} spellCheck={false} disabled={loading} onBlur={(e) => rename(e.currentTarget)} onKeyDown={(e) => { if (e.key === "Escape") e.currentTarget.value = active; if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
              <CodeBox key={active} lang="proto" value={files[active]} minH={140} onChange={(text) => put({ protoFiles: { ...files, [active]: text } })} />
              <div className="hint">Match import paths such as common/types.proto. Standard google/protobuf imports are included.</div>
            </div>
          </details>
        </> : <div className="hint">Choose your .proto files and their custom imports.</div>}
      </div>}
      <GrpcBrowser request={request} disabled={loading} onPick={(method) => put({ method })} />
      <details className="bq-grpc-advanced">
        <summary>Connection and limits</summary>
        <div className="bq-grpc-advanced-body">
          <label className="f"><span className="vault-lbl">Message limit <Tip text="Applies separately to request and response messages. Server streams are collected until completion, timeout or this limit." /></span><input type="number" className="input" min={1} max={10000} step={1} value={value.maxMessages || ""} placeholder="1000" onChange={(e) => put({ maxMessages: e.target.value ? Math.max(1, Math.min(10000, Math.floor(Number(e.target.value) || 1))) : undefined })} /></label>
          <div className="hint">grpc:// uses plaintext; grpcs:// and a bare host use TLS. Auth and timeout come from this request's tabs.</div>
        </div>
      </details>
    </div>
  );
}
