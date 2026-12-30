// SCR-SPEC-PULL — what a pull request changes in the specs (US-H11.6), at /w/:ws/specs/:repo/pulls/:number: the changed specs as
// text with their stories and criteria marked, or the raw diff. It shows one commit: a newer one is only announced (AC5).
// US-H11.8: and approves it (./Approve).
// (API-SPECPULL-GET, API-SPECREPO-LIST, API-WORKSPACE-LIST)
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { listSpecRepos } from "../api";
import { PortalShell } from "../portal/PortalShell";
import { Screen } from "../Screen";
import { useLoad, useWorkspace } from "../util";
import { getSpecPull, getSpecPullHead, type SpecPullSpec, type SpecPullStory, type SpecPullView } from "./api";
import { Approve, FORGE } from "./Approve";
import { specPullsUrl, type Place } from "./links";
import { withoutTitle } from "./markdown";
import { SpecText } from "./SpecPage";

/** AC5: how often the forge is asked for the last commit. */
const POLL_MS = 60_000;
type Change = SpecPullStory["ac"][number]["change"];
const MARK: Record<NonNullable<Change>, string> = { added: "Added", changed: "Changed", removed: "Removed", ticked: "Ticked", unticked: "Unticked" };

/** Where the texts are, but for the file's path. */
type At = Omit<Place, "path">;

const Mark = ({ change }: { change: Change }) => change && <> <span className="pill">{MARK[change]}</span></>;
const titleOf = (s: { id: string; title: string }): string => [s.id, s.title].filter(Boolean).join(" — ");

/** AC1, AC2 */
function StoryChanges({ story, at }: { story: SpecPullStory; at: At }) {
  // Drawn once opened: a diagram can't be measured while it is hidden.
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={story.id}>
      <h3>{titleOf(story)}<Mark change={story.change} /></h3>
      {story.ac.length > 0 && (
        <ul>
          {story.ac.map((a, i) => (
            <li key={i} style={{ listStyle: "none" }}>
              <input type="checkbox" disabled checked={a.done} aria-label={a.done ? "Ticked" : "Not ticked"} />{" "}
              <strong>{a.id}</strong>{" "}
              {a.before === null ? <span>{a.text}</span> : <><del className="hl-del">{a.before}</del>{" "}<ins className="hl-ins">{a.text}</ins></>}
              <Mark change={a.change} />
            </li>
          ))}
        </ul>
      )}
      {story.body && (
        <details onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Full text of the story</summary>
          {open && <SpecText text={withoutTitle(story.body)} at={{ ...at, path: story.path }} anchors={`${story.id}-`} />}
        </details>
      )}
    </section>
  );
}

/** AC1 */
function SpecChanges({ spec, at }: { spec: SpecPullSpec; at: At }) {
  return (
    <section aria-label={spec.id || spec.path}>
      <h2>{titleOf(spec)}<Mark change={spec.change} /></h2>
      <p className="muted"><span className="pill">{spec.status}</span> <code>{spec.path}</code></p>
      {spec.body && <SpecText text={withoutTitle(spec.body)} at={{ ...at, path: `${spec.path}/spec.md` }} anchors={`${spec.id || spec.path}-`} />}
      {!spec.body && !spec.stories.some((s) => s.change) && <p className="muted">Only other files of this spec changed: the Diff tab shows them.</p>}
      {spec.stories.map((s) => <StoryChanges key={s.path} story={s} at={at} />)}
    </section>
  );
}

const lineClass = (line: string): string | undefined => (line.startsWith("+") ? "hl-ins" : line.startsWith("-") ? "hl-del" : undefined);

/** AC3 */
function Diff({ pull }: { pull: SpecPullView }) {
  return (
    <>
      {pull.files.length === 0 && <p className="muted">No file under specs/ changed.</p>}
      {pull.files.map((f) => (
        <section key={f.path} aria-label={f.path}>
          <h2><code>{f.path}</code></h2>
          <pre className="body">{f.diff.split("\n").map((line, i) => <span key={i} className={lineClass(line)}>{`${line}\n`}</span>)}</pre>
        </section>
      ))}
      {pull.outside > 0 && (
        <p>
          <a href={`${pull.url}/${pull.forge === "github" ? "files" : "diffs"}`} target="_blank" rel="noreferrer">
            {`${pull.outside} ${pull.outside === 1 ? "file" : "files"} outside specs/ on ${FORGE[pull.forge]}`}
          </a>
        </p>
      )}
    </>
  );
}

export function SpecPull() {
  const { ws = "", repo = "", number = "" } = useParams();
  const workspace = useWorkspace(ws);
  const repos = useLoad(() => listSpecRepos(ws), [ws]);
  const key = JSON.stringify([ws, repo, number]);
  const loaded = useLoad(async () => ({ key, pull: await getSpecPull(ws, repo, number) }), [key]);
  // useLoad keeps the last answer until the next one: another pull request's changes are not this one's.
  const pull = loaded.data?.key === key ? loaded.data.pull : undefined;
  const [tab, setTab] = useState<"changes" | "diff">("changes");
  const [moved, setMoved] = useState(false);

  // AC5: only the last commit is asked for; what is shown changes with Reload alone.
  useEffect(() => {
    setMoved(false);
    if (!pull) return;
    let live = true;
    const timer = setInterval(() => {
      if (document.hidden) return;
      getSpecPullHead(ws, repo, number).then(
        ({ commit }) => { if (live) setMoved(!!commit && commit !== pull.commit); },
        // The next look may work.
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pull, ws, repo, number]);

  // The hub has no branch of a fork: links to other specs open them on the target branch.
  const at: At | undefined = pull && {
    ws, repo, branch: pull.fork ? pull.target : pull.source, ref: pull.commit, url: repos.data?.repos.find((r) => r.id === repo)?.url ?? "",
  };
  const tabButton = (id: typeof tab, label: string) => (
    <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
  );

  return (
    <Screen id="SCR-SPEC-PULL">
      <PortalShell ws={ws} tab="specs" role={workspace.data?.role} side={<Link to={specPullsUrl(ws, repo)}>All pull requests</Link>}>
        <article className="doc">
          {loaded.error && <p className="error" role="alert">{loaded.error}</p>}
          {!pull && !loaded.error && <p className="loading">Loading…</p>}
          {pull && at && (
            <>
              <h1>{`#${pull.number} ${pull.title}`}</h1>
              <p className="muted">
                <code>{pull.source}</code> → <code>{pull.target}</code>{` · by ${pull.author}${pull.fork ? ", from a fork" : ""} · commit `}
                <code title={pull.commit}>{pull.commit.slice(0, 7)}</code>
              </p>
              <p>
                {pull.approvers.length ? `Approved by ${pull.approvers.join(", ")}` : "Not approved yet"}{" · "}
                <a href={pull.url} target="_blank" rel="noreferrer">{`Open on ${FORGE[pull.forge]}`}</a>
              </p>
              <Approve ws={ws} repo={repo} pull={pull} reload={loaded.reload} />
              {moved && (
                <div className="banner warn" role="status">
                  <span>New commits arrived: this page still shows the one above.</span>
                  <button type="button" className="btn" onClick={loaded.reload}>Reload</button>
                </div>
              )}
              <div className="tabs" role="tablist" aria-label="Show">
                {tabButton("changes", "Changes")}
                {tabButton("diff", "Diff")}
              </div>
              {tab === "diff" ? <Diff pull={pull} /> : (
                <>
                  {pull.specs.length === 0 && <p className="muted">This pull request changes no spec{pull.files.length ? ": the Diff tab shows the files it changes under specs/" : ""}.</p>}
                  {pull.specs.map((s) => <SpecChanges key={s.path} spec={s} at={at} />)}
                </>
              )}
            </>
          )}
        </article>
      </PortalShell>
    </Screen>
  );
}
