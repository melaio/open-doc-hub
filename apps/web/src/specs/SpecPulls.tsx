// SCR-SPEC-PULLS — a spec repository's open pull requests that match its branch rules (US-H11.5), at /w/:ws/specs/:repo/pulls.
// (API-SPECPULL-LIST, API-SPECREPO-LIST, API-WORKSPACE-LIST)
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { enc, listSpecRepos } from "../api";
import { PortalShell } from "../portal/PortalShell";
import { Screen } from "../Screen";
import { useLoad, useWorkspace } from "../util";
import { listSpecPulls, type SpecPull, type SpecPullList } from "./api";
import { ruleText, specListUrl, specName, specPullUrl } from "./links";

const APPROVAL: Record<SpecPull["approval"], string> = { approved: "Approved", changes_requested: "Changes requested", pending: "Not approved" };

function Pulls({ ws, repo, pulls }: { ws: string; repo: string; pulls: SpecPull[] }) {
  if (!pulls.length) return <p className="muted">No open pull requests to show.</p>;
  return (
    <table aria-label="Pull requests">
      <thead>
        <tr><th>Number</th><th>Title</th><th>Author</th><th>Source</th><th>Target</th><th>Changed specs</th><th>Approval</th></tr>
      </thead>
      <tbody>
        {pulls.map((p) => (
          <tr key={p.number}>
            <td>{`#${p.number}`}</td>
            <td><Link to={specPullUrl(ws, repo, p.number)}>{p.title}</Link></td>
            <td>{p.author}</td>
            <td><code>{p.source}</code></td>
            <td><code>{p.target}</code></td>
            <td>{p.specs.map(specName).join(", ") || "none"}</td>
            <td><span className="pill">{APPROVAL[p.approval]}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** AC7: why the repository has no pull requests here; a missing token is the owner's to add. */
function Unavailable({ ws, reason, owner }: { ws: string; reason: NonNullable<SpecPullList["unavailable"]>; owner: boolean }) {
  return (
    <p>
      {reason.message}
      {reason.why === "token" && (owner
        ? <> Attach it again in <Link to={`/w/${enc(ws)}/manage/spec-repos`}>Spec repositories</Link>.</>
        : " Ask an owner of this workspace.")}
    </p>
  );
}

export function SpecPulls() {
  const { ws = "", repo = "" } = useParams();
  const workspace = useWorkspace(ws);
  const repos = useLoad(() => listSpecRepos(ws), [ws]);
  const [onlySpecs, setOnlySpecs] = useState(true);
  const loaded = useLoad(async () => ({ repo, onlySpecs, list: await listSpecPulls(ws, repo, !onlySpecs) }), [ws, repo, onlySpecs]);
  // useLoad keeps the last answer until the next one: another repository's or filter's pull requests are not these.
  const last = loaded.data?.repo === repo ? loaded.data : undefined;
  const list = last?.onlySpecs === onlySpecs ? last.list : undefined;
  const rules = last?.list.rules;

  return (
    <Screen id="SCR-SPEC-PULLS">
      <PortalShell ws={ws} tab="specs" role={workspace.data?.role} side={<p className="muted">The open pull requests that change this repository's specs.</p>}>
        <section aria-label="Pull requests">
          <h1>Pull requests</h1>
          <p className="muted">
            <code>{repos.data?.repos.find((r) => r.id === repo)?.url}</code> · <Link to={specListUrl(ws, repo)}>Specs of this repository</Link>
          </p>
          {loaded.error && <p className="error" role="alert">{loaded.error}</p>}
          {!list && !loaded.error && <p className="muted">Loading the pull requests…</p>}
          {last?.list.unavailable ? <Unavailable ws={ws} reason={last.list.unavailable} owner={workspace.data?.role === "owner"} /> : (
            <>
              <div className="ci-filters" role="group" aria-label="Filter">
                <label>
                  {/* AC3: without a rule the list is always those that change specs/. */}
                  <input type="checkbox" checked={onlySpecs} disabled={rules?.length === 0} onChange={(e) => setOnlySpecs(e.target.checked)} />
                  Only pull requests that touch specs/
                </label>
              </div>
              {rules && (
                <p className="muted small">
                  {rules.length ? `Branch rules: ${rules.map(ruleText).join(", ")}` : "No branch rule is set: every open pull request that changes specs/ is listed."}
                </p>
              )}
              {list && <Pulls ws={ws} repo={repo} pulls={list.pulls} />}
            </>
          )}
        </section>
      </PortalShell>
    </Screen>
  );
}
