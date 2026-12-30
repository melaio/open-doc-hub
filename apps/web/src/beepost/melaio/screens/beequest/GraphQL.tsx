// Beepost's GraphQL query, variables, operations and schema explorer.
import { useEffect, useMemo, useRef, useState } from "react";
import { autocompletion } from "@codemirror/autocomplete";
import { linter } from "@codemirror/lint";
import { EditorView, tooltips } from "@codemirror/view";
import type { GraphQLSchema } from "graphql";
import { api, errMsg } from "../../lib/ipc";
import { Select } from "../../components/Select";
import { withInherited, type ReqData } from "../../lib/beequest/model";
import { graphqlOperations } from "../../lib/beequest/graphql";
import { graphqlCompletion, graphqlDiagnostics, graphqlFields, graphqlSchemaRequest, graphqlSchemas, graphqlTypes } from "../../lib/beequest/graphql-schema";
import { scopeNow, useBee } from "../../store/beequest";
import { CodeBox } from "./CodeBox";

type Body = ReqData["body"];

export function GraphQLBody({ body, request, itemId, onChange }: {
  body: Body; request: ReqData; itemId: string; onChange(patch: Partial<Body>): void;
}) {
  const items = useBee((b) => b.items);
  const envId = useBee((b) => b.envId);
  const profiles = useBee((b) => b.profileOf);
  const vars = useBee((b) => b.vars);
  const effective = withInherited(request, items, items.find((i) => i.id === itemId));
  // Body edits do not re-resolve the endpoint or reset the loaded schema.
  const key = JSON.stringify({
    itemId, request: { ...effective.req, body: undefined, pre: undefined, post: undefined },
    inherited: effective.vars, env: items.find((i) => i.id === envId), profiles, vars,
  });
  const [ready, setReady] = useState<{ key: string; url: string }>();
  const [entry, setEntry] = useState<{ url: string; schema?: GraphQLSchema }>();
  const [problem, setProblem] = useState<{ key: string; text: string }>();
  const [busy, setBusy] = useState<string>();
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const editor = useRef<EditorView | null>(null);
  const [at, setAt] = useState(0);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState("");
  const active = ready?.key === key;
  const schema = active && entry?.url === ready.url ? entry.schema : undefined;
  const error = problem?.key === key ? problem.text : undefined;

  useEffect(() => {
    const own = ++generation.current;
    controller.current?.abort();
    setBusy(undefined);
    setProblem(undefined);
    void (async () => {
      const scope = await scopeNow();
      const q = graphqlSchemaRequest(effective.req, { ...scope, env: { ...effective.vars, ...scope.env } });
      if (generation.current !== own) return;
      setReady({ key, url: q.url });
      setEntry({ url: q.url, schema: graphqlSchemas.get(q.url) });
    })().catch((e: unknown) => {
      if (generation.current === own) setProblem({ key, text: errMsg(e) });
    });
    return () => { generation.current++; controller.current?.abort(); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchSchema = async () => {
    const own = ++generation.current;
    controller.current?.abort();
    const ctl = new AbortController();
    controller.current = ctl;
    setBusy(key);
    setProblem(undefined);
    try {
      const scope = await scopeNow();
      if (generation.current !== own) return;
      const q = graphqlSchemaRequest(effective.req, { ...scope, env: { ...effective.vars, ...scope.env } });
      setReady({ key, url: q.url });
      setEntry({ url: q.url, schema: graphqlSchemas.get(q.url) });
      const loaded = await graphqlSchemas.fetch(q, (req, signal) => api.beeSend(req, signal), ctl.signal, true);
      if (generation.current === own) setEntry({ url: q.url, schema: loaded });
    } catch (e) {
      if (generation.current === own && !ctl.signal.aborted) setProblem({ key, text: errMsg(e) });
    } finally {
      if (generation.current === own) setBusy(undefined);
    }
  };

  const extensions = useMemo(() => [
    tooltips({ parent: document.body }),
    autocompletion({ override: [(ctx) => {
      if (!schema) return null;
      const context = graphqlCompletion(schema, ctx.state.doc.toString(), ctx.pos);
      if (!context) return null;
      return {
        from: context.from, validFor: /^[_0-9A-Za-z]*$/,
        options: context.options.map((h) => ({ label: h.name, detail: h.detail, info: h.description, apply: h.insert, type: "property" })),
      };
    }], icons: false }),
    linter((view) => schema ? graphqlDiagnostics(schema, view.state.doc.toString()).map((d) => ({ ...d, severity: "error" as const })) : [], { delay: 200 }),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) setAt(update.state.selection.main.head);
    }),
  ], [schema]);

  const names = graphqlOperations(body.text);
  const named = [...new Set(names.filter(Boolean))];
  const selected = body.operationName ?? "";
  const types = schema ? graphqlTypes(schema, search) : [];
  const typeName = types.some((t) => t.name === picked) ? picked : types.find((t) => t.name === schema?.getQueryType()?.name)?.name ?? types[0]?.name ?? "";
  const type = schema?.getType(typeName);
  const fields = schema ? graphqlFields(schema, typeName) : [];
  const context = schema ? graphqlCompletion(schema, body.text, at) : null;
  const canInsert = context?.kind === "field" && context.parent === typeName;
  const insert = (name: string) => {
    const view = editor.current;
    if (!view || !schema) return;
    // Re-read the live caret; an explorer click must not use an obsolete document position.
    const current = graphqlCompletion(schema, view.state.doc.toString(), view.state.selection.main.head);
    if (current?.kind !== "field" || current.parent !== typeName) return;
    const field = current.options.find((h) => h.name === name);
    if (!field) return;
    view.dispatch({
      changes: { from: current.from, to: view.state.selection.main.head, insert: field.insert },
      selection: { anchor: current.from + field.insert.length }, scrollIntoView: true,
    });
    view.focus();
  };

  return (
    <>
      <div className="bq-row">
        <button type="button" className="btn sm" disabled={!active || busy === key} onClick={() => void fetchSchema()}>{busy === key ? "Fetching schema…" : "Fetch schema"}</button>
        <span className="hint" role="status">{schema ? "Schema cached for this URL. Fetch again to refresh." : "Fetch the schema for field suggestions and query validation."}</span>
      </div>
      {error && <div className="bq-grpc-error" role="alert">{error}</div>}
      {(names.length > 1 || selected) && <label className="f">
        <span className="vault-lbl">Operation</span>
        <Select value={selected} onChange={(v) => onChange({ operationName: v || undefined })} options={[
          { value: "", label: names.length > 1 ? "Choose an operation…" : "Automatic" },
          ...(selected && !named.includes(selected) ? [{ value: selected, label: `${selected} (no longer in query)` }] : []),
          ...named.map((name) => ({ value: name, label: name })),
        ]} />
      </label>}
      {names.length > 1 && names.some((name) => !name) && <div className="bq-warnline">Name every operation before choosing which one to send.</div>}
      <div role="group" aria-label="GraphQL query">
        <div className="vault-lbl">Query</div>
        <CodeBox value={body.text} minH={160} extensions={extensions} onEditor={(view) => { editor.current = view; }} onChange={(text) => onChange({ text })} placeholder={'query GetUser($id: ID!) {\n  user(id: $id) { id name }\n}'} />
      </div>
      {schema && <details className="bq-ref bq-graphql-explorer" open>
        <summary>Schema explorer</summary>
        <div className="bq-graphql-controls">
          <input className="input" aria-label="Find GraphQL type" placeholder="Find type…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select ariaLabel="GraphQL type" value={typeName} onChange={setPicked}
            options={types.length ? types.map((t) => ({ value: t.name, label: t.name })) : [{ value: "", label: "No matching types" }]} />
        </div>
        {type?.description && <div className="hint">{type.description}</div>}
        {!!fields.length && <div className="hint">Place the query cursor inside a {typeName} selection to insert a field.</div>}
        <div className="bq-graphql-fields">
          {fields.map((field) => <div className="bq-graphql-field" key={field.name}>
            <div><code>{field.name}</code> <span className="faint">{field.detail}</span>{field.description && <div className="hint">{field.description}</div>}</div>
            <button type="button" className="btn ghost xs" disabled={!canInsert} aria-label={`Insert ${typeName}.${field.name}`} onClick={() => insert(field.name)}>Insert</button>
          </div>)}
          {type && !fields.length && <div className="hint">{typeName} is a scalar type.</div>}
        </div>
      </details>}
      <div role="group" aria-label="GraphQL variables">
        <div className="vault-lbl">Variables (JSON)</div>
        <CodeBox vars lang="json" value={body.variables ?? "{}"} minH={100} onChange={(variables) => onChange({ variables })} placeholder={'{\n  "id": "{{userId}}"\n}'} />
      </div>
    </>
  );
}
