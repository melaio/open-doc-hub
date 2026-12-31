// SCR-APIREF-PICKER — the API Reference tab of the portal (US-H2.3/AC1): the APIs of the user's workspaces grouped by
// category, each with its version; choosing one opens its SCR-APIREF-OVERVIEW (apiref/ApiRefPage.tsx).
// `/w/<ws>/api/<METHOD>/<path>` is where an api: link in a guide goes (US-H2.1/AC7): it opens that endpoint's
// SCR-APIREF-ENDPOINT when its collection has an OpenAPI document, else a short page with the endpoint and its Run in
// Beepost button.
// Calls: API-APIREF-LIST, API-GUIDE-ENDPOINTS, API-WORKSPACE-LIST, API-MELAIO-OPEN.
import type { ReactNode } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router-dom";
import type { Access } from "../api";
import { Screen } from "../Screen";
import { useLoad, useWorkspace, type Loaded } from "../util";
import { listEndpoints } from "./api";
import { apiUrl, byCategory, endpointOfRest, endpointUrl, listApis, openApiPath, type ApiListed } from "./apiref/api";
import { RunInBeepost } from "./apiref/RunInBeepost";
import { apiRefUrl, endpointKey } from "./markdown";
import { PortalShell } from "./PortalShell";

export function ApiReference() {
  const { ws = "", "*": rest = "" } = useParams();
  const at = endpointOfRest(rest);
  const workspace = useWorkspace(ws);
  const apis = useLoad(() => listApis(), []);
  return at
    ? <EndpointLink ws={ws} method={at.method} path={at.path} role={workspace.data?.role} apis={apis} />
    : <Picker ws={ws} role={workspace.data?.role} apis={apis} />;
}

interface PickerApi { title: string; version: string; category: string | null }

/** The picker's sidebar, here and on SCR-PUBLIC-DOCS: each API by name. */
export function ApiNav<T extends PickerApi>({ apis, to }: { apis: T[]; to(api: T): string }) {
  return (
    <nav className="tree" aria-label="APIs">
      <ul>
        {apis.map((a) => <li key={to(a)}><NavLink to={to(a)}>{a.title}</NavLink></li>)}
      </ul>
    </nav>
  );
}

/** The picker's APIs by category, here and on SCR-PUBLIC-DOCS. */
export function ApiCategories<T extends PickerApi>({ apis, to, about }: { apis: T[]; to(api: T): string; about?(api: T): ReactNode }) {
  return byCategory(apis).map((g) => (
    <section key={g.category ?? ""} aria-label={g.label} className="api-group">
      <h2>{g.label}</h2>
      <ul className="api-list">
        {g.apis.map((a) => (
          <li key={to(a)}>
            <Link to={to(a)}>{a.title}</Link>{" "}
            <span className="pill" title="Version">{a.version}</span>
            {about && <span className="muted small"> {about(a)}</span>}
          </li>
        ))}
      </ul>
    </section>
  ));
}

function Picker({ ws, role, apis }: { ws: string; role?: Access | null; apis: Loaded<ApiListed[]> }) {
  const list = apis.data ?? [];
  const to = (a: ApiListed) => apiUrl(a.workspace, a.collection);
  return (
    <Screen id="SCR-APIREF-PICKER">
      <PortalShell
        ws={ws}
        tab="api"
        role={role}
        side={<ApiNav apis={list} to={to} />}
      >
        <article className="doc">
          <h1>API Reference</h1>
          <p className="muted">The APIs of your workspaces, by category. Importing an OpenAPI document into a collection adds its API here.</p>
          {apis.error && <p className="error" role="alert">{apis.error}</p>}
          {apis.data && !list.length && <p className="muted" role="note">No API yet: import an OpenAPI document into a collection.</p>}
          <ApiCategories apis={list} to={to} about={(a) => `${a.workspace} / ${a.collection} · ${a.spec}`} />
        </article>
      </PortalShell>
    </Screen>
  );
}

function EndpointLink({ ws, method, path, role, apis }: { ws: string; method: string; path: string; role?: Access | null; apis: Loaded<ApiListed[]> }) {
  const endpoints = useLoad(() => listEndpoints(ws), [ws]);
  const list = endpoints.data ?? [];
  const chosen = list.find((e) => endpointKey(e.method, e.path) === endpointKey(method, path));
  // US-H2.3: the collection has an OpenAPI document: its reference page of the endpoint.
  if (chosen && apis.data?.some((a) => a.workspace === ws && a.collection === chosen.collection)) {
    return <Navigate replace to={endpointUrl(ws, chosen.collection, method, openApiPath(path))} />;
  }
  const waiting = !!chosen && !apis.data && !apis.error;

  return (
    <Screen id="SCR-APIREF-ENDPOINT">
      <PortalShell
        ws={ws}
        tab="api"
        role={role}
        side={
          <nav className="tree" aria-label="Endpoints">
            <ul>
              {list.map((e) => (
                <li key={`${e.method} ${e.path} ${e.collection}/${e.file}`}>
                  <NavLink to={apiRefUrl(ws, e.method, e.path)} end><span className={`mb ${e.method.toLowerCase()}`}>{e.method}</span>{e.name}</NavLink>
                </li>
              ))}
            </ul>
          </nav>
        }
      >
        <article className="doc">
          {endpoints.error && <p className="error" role="alert">{endpoints.error}</p>}
          {waiting && <p className="loading">Loading…</p>}
          {endpoints.data && !chosen && (
            <>
              <h1>{method} {path}</h1>
              <p className="error" role="alert">No endpoint {method} {path} in this workspace.</p>
            </>
          )}
          {chosen && !waiting && (
            <>
              <div className="eyebrow">{chosen.collection}</div>
              <h1>{chosen.name}</h1>
              <RunInBeepost ws={ws} col={chosen.collection} notebook={chosen.file} method={chosen.method} path={chosen.path} />
            </>
          )}
        </article>
      </PortalShell>
    </Screen>
  );
}
