// SCR-SPEC-LIST — the specs of a spec repository on one branch (US-H11.3), at /w/:ws/specs/:repo?branch=<branch>; without a
// repository it shows the first one, without a branch the default one. Search, status and Show archived filter the list here.
// (API-SPEC-LIST, API-SPECREPO-LIST, API-WORKSPACE-LIST)
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { listSpecRepos } from "../api";
import { PortalShell } from "../portal/PortalShell";
import { Screen } from "../Screen";
import { useLoad, useWorkspace } from "../util";
import { listSpecs, type SpecListView, type SpecRow } from "./api";
import { specListUrl, specPageUrl, specPullsUrl } from "./links";

type Status = "" | SpecRow["status"];

/** AC3, AC4: the specs that match every filter; the query is a part of the id or the title. */
function visible(specs: SpecRow[], query: string, status: Status, archived: boolean): SpecRow[] {
  const q = query.trim().toLowerCase();
  return specs.filter((s) =>
    (archived || !s.archived) && (!status || s.status === status) && (s.id.toLowerCase().includes(q) || s.title.toLowerCase().includes(q)));
}

function Specs({ list, shown, urlOf }: { list: SpecListView; shown: SpecRow[]; urlOf(path: string): string }) {
  if (!list.folder) return <p className="muted">The branch {list.ref} has no <code>specs/</code> folder.</p>;
  if (!list.specs.length) return <p className="muted">No specs in <code>specs/</code> on the branch {list.ref}.</p>;
  if (!shown.length) return <p className="muted">No specs match.</p>;
  return (
    <table aria-label="Specs">
      <thead>
        <tr><th>ID</th><th>Title</th><th>Status</th><th>Stories done</th></tr>
      </thead>
      <tbody>
        {shown.map((s) => (
          <tr key={s.path}>
            <td>{s.id}</td>
            <td>
              <Link to={urlOf(s.path)}>{s.title}</Link>
              {s.archived && <> <span className="pill">Archived</span></>}
              {s.onlyHere && <> <span className="pill">{`Approved on ${list.ref}, not in ${list.defaultBranch} yet`}</span></>}
            </td>
            <td><span className="pill">{s.status}</span></td>
            <td>{`${s.done}/${s.total}`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SpecList() {
  const { ws = "", repo: chosen } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const workspace = useWorkspace(ws);
  const repos = useLoad(() => listSpecRepos(ws), [ws]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("");
  const [archived, setArchived] = useState(false);

  const branch = params.get("branch") ?? "";
  const all = repos.data?.repos ?? [];
  const repo = chosen ?? all[0]?.id;
  const loaded = useLoad(async () => (repo ? { repo, branch, list: await listSpecs(ws, repo, branch) } : undefined), [ws, repo, branch]);
  // useLoad keeps the last answer until the next one: another repository's or branch's specs are not this one's.
  const last = loaded.data?.repo === repo ? loaded.data?.list : undefined;
  const list = loaded.data?.branch === branch ? last : undefined;

  const defaultBranch = last?.defaultBranch ?? all.find((r) => r.id === repo)?.defaultBranch ?? "";
  const current = branch || defaultBranch;
  const branches = last?.branches ?? [];
  const urlOf = (id: string, ref = "") => specListUrl(ws, id, ref);
  const error = repos.error ?? loaded.error;

  return (
    <Screen id="SCR-SPEC-LIST">
      <PortalShell ws={ws} tab="specs" role={workspace.data?.role} side={<p className="muted">The specs of this workspace's repositories, by branch.</p>}>
        <section aria-label="Specs">
          <h1>Specs</h1>
          {repo && (
            <div className="ci-filters" role="group" aria-label="Filter">
              {all.length > 1 && (
                <label>
                  Repository
                  <select aria-label="Repository" value={repo} onChange={(e) => navigate(urlOf(e.target.value))}>
                    {all.map((r) => <option key={r.id} value={r.id}>{r.url}</option>)}
                  </select>
                </label>
              )}
              <label>
                Branch
                <select aria-label="Branch" value={current} onChange={(e) => navigate(urlOf(repo, e.target.value === defaultBranch ? "" : e.target.value))}>
                  {(branches.includes(current) ? branches : [current, ...branches]).map((b) => <option key={b}>{b}</option>)}
                </select>
              </label>
              <input type="search" aria-label="Search specs" placeholder="Search by id or title" value={query} onChange={(e) => setQuery(e.target.value)} />
              <label>
                Status
                <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                  <option value="">All</option>
                  <option value="draft">Draft</option>
                  <option value="approved">Approved</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
                Show archived
              </label>
            </div>
          )}
          {repo && <p><Link to={specPullsUrl(ws, repo)}>Pull requests</Link></p>}
          {error && (
            <p className="error" role="alert">
              {error}
              {repo && branch && <> <Link to={urlOf(repo)}>Show the default branch</Link></>}
            </p>
          )}
          {repos.data && !repo && <p className="muted">No spec repository is attached to this workspace.</p>}
          {repo && !list && !error && <p className="muted">Loading the specs…</p>}
          {repo && list && (
            <Specs list={list} shown={visible(list.specs, query, status, archived)} urlOf={(path) => specPageUrl(ws, repo, path, branch)} />
          )}
          {list && list.problems.length > 0 && (
            <section aria-labelledby="spec-problems">
              <h2 id="spec-problems">Problems ({list.problems.length})</h2>
              <ul>
                {list.problems.map((p, i) => <li key={i}>{p.file && <><code>{p.file}</code> </>}{p.reason}</li>)}
              </ul>
            </section>
          )}
        </section>
      </PortalShell>
    </Screen>
  );
}
