// The page of a path under specs/ (US-H11.4), at /w/:ws/specs/:repo/<path>?branch=<branch>; what the path holds decides the
// screen: SCR-SPEC-DETAIL (a spec, or its design), SCR-SPEC-STORY (a story with its report) or SCR-SPEC-DOC (another Markdown
// file, and what can't be shown).
// Calls: API-SPEC-GET, API-WORKSPACE-LIST.
import { useEffect, useMemo, type ReactNode } from "react";
import type { Options } from "react-markdown";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { Markdown } from "../Markdown";
import { components } from "../portal/GuideDetail";
import { PortalShell } from "../portal/PortalShell";
import { Screen } from "../Screen";
import { useLoad, useWorkspace } from "../util";
import { getSpecDoc, type SpecDoc, type StoryRow } from "./api";
import { specListUrl, specPageUrl, type Place } from "./links";
import { specMarkdown, withoutTitle } from "./markdown";

const SCREENS: Record<SpecDoc["kind"], string> = { spec: "SCR-SPEC-DETAIL", story: "SCR-SPEC-STORY", doc: "SCR-SPEC-DOC" };

/** Gives the address of another page on the same branch. */
type UrlOf = (path: string) => string;

/** A spec file's Markdown; US-H11.6 shows it too. */
export function SpecText({ text, at, anchors }: { text: string; at: Place; anchors?: string }) {
  const { ws, repo, branch, ref, url, path } = at;
  const plugins = useMemo<Options["remarkPlugins"]>(
    () => [[specMarkdown, { ws, repo, branch, ref, url, path, anchors }]],
    [ws, repo, branch, ref, url, path, anchors],
  );
  return <Markdown text={text} remarkPlugins={plugins} components={components} />;
}

/** AC1 */
function SpecView({ doc, urlOf, children }: { doc: SpecDoc; urlOf: UrlOf; children: ReactNode }) {
  const { spec, design, stories } = doc;
  const onDesign = doc.path === design;
  const tab = (label: string, path: string, on: boolean) => (
    <Link to={urlOf(path)} className={`btn ghost${on ? " active" : ""}`} aria-current={on ? "page" : undefined}>{label}</Link>
  );
  return (
    <>
      <h1>{[spec?.id, spec?.title].filter(Boolean).join(" — ")}</h1>
      {spec && (
        <p className="muted">
          <span className="pill">{spec.status}</span>
          {spec.archived && <> <span className="pill">Archived</span></>}
          {` ${spec.done}/${spec.total} stories done`}
        </p>
      )}
      {design && spec && (
        <nav className="tabs" aria-label="Documents of the spec">
          {tab("Spec", spec.path, !onDesign)}
          {tab("Design", design, onDesign)}
        </nav>
      )}
      {doc.body ? children : <p className="muted">This spec has no <code>spec.md</code>.</p>}
      {!onDesign && stories.length > 0 && (
        <section aria-labelledby="spec-stories">
          <h2 id="spec-stories">Stories</h2>
          <table>
            <thead>
              <tr><th>ID</th><th>Title</th><th>Status</th><th>Criteria ticked</th></tr>
            </thead>
            <tbody>
              {stories.map((s) => (
                <tr key={s.path}>
                  <td>{s.id}</td>
                  <td><Link to={urlOf(s.path)}>{s.title || s.id}</Link></td>
                  <td><span className="pill">{s.status}</span></td>
                  <td>{`${s.done}/${s.total}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function WaitsFor({ stories, urlOf }: { stories: StoryRow[]; urlOf: UrlOf }) {
  return (
    <section aria-labelledby="story-after">
      <h2 id="story-after">Waits for</h2>
      <ul>
        {stories.map((s) => (
          <li key={s.id}>
            {s.path ? <Link to={urlOf(s.path)}>{`${s.id} ${s.title}`}</Link> : s.id}{" "}
            <span className="pill">{s.path ? s.status : "not found"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** AC2 */
function StoryView({ doc, story, urlOf, at, children }: {
  doc: SpecDoc; story: NonNullable<SpecDoc["story"]>; urlOf: UrlOf; at: Place; children: ReactNode;
}) {
  return (
    <>
      <h1>{[story.id, story.title].filter(Boolean).join(" — ")}</h1>
      <p className="muted">
        <span className="pill">{story.status}</span>
        {story.kind && <> <span className="pill">{story.kind}</span></>}
        {story.priority && <> <span className="pill">{`Priority ${story.priority}`}</span></>}
        {` ${story.acDone}/${story.ac.length} criteria ticked`}
      </p>
      {story.note && <p className="muted">{story.note}</p>}
      {doc.after.length > 0 && <WaitsFor stories={doc.after} urlOf={urlOf} />}
      {/* A slice's file only names its criteria: the words are its use cases'. */}
      {story.kind === "slice" && story.ac.length > 0 && (
        <section aria-labelledby="slice-criteria">
          <h2 id="slice-criteria">Criteria of the use cases</h2>
          <ul>
            {story.ac.map((a) => (
              <li key={`${a.uc}/${a.id}`} style={{ listStyle: "none" }}>
                <input type="checkbox" disabled checked={a.done} aria-label={a.done ? "Ticked" : "Not ticked"} />{" "}
                <strong>{`${a.uc}/${a.id}`}</strong> {a.text}
              </li>
            ))}
          </ul>
        </section>
      )}
      {children}
      {doc.report && (
        <section aria-labelledby="story-report">
          <h2 id="story-report">Report</h2>
          <SpecText text={withoutTitle(doc.report.body)} at={{ ...at, path: doc.report.path }} anchors="report-" />
        </section>
      )}
    </>
  );
}

export function SpecPage() {
  const { ws = "", repo = "", "*": rest = "" } = useParams();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const workspace = useWorkspace(ws);
  const branch = params.get("branch") ?? "";
  const path = `specs/${rest}`;
  const key = JSON.stringify([ws, repo, path, branch]);
  const loaded = useLoad(async () => ({ key, doc: await getSpecDoc(ws, repo, path, branch) }), [key]);
  // useLoad keeps the last answer until the next one: another file's text is not this one's.
  const doc = loaded.data?.key === key ? loaded.data.doc : undefined;

  // The browser looked for the address's #heading before the text was there.
  useEffect(() => {
    if (!doc) return;
    if (!hash) {
      window.scrollTo({ top: 0 });
      return;
    }
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep it as it is
    }
    document.getElementById(id)?.scrollIntoView();
  }, [doc, hash]);

  const urlOf: UrlOf = (p) => specPageUrl(ws, repo, p, branch);
  const at: Place | undefined = doc && { ws, repo, branch, ref: doc.ref, url: doc.url, path: doc.path };
  // The screen shows a spec's or a story's title itself.
  const titled = doc?.kind === "story" || (doc?.kind === "spec" && doc.path !== doc.design);
  const text = doc && at && <SpecText text={titled ? withoutTitle(doc.body) : doc.body} at={at} />;

  return (
    <Screen id={SCREENS[doc?.kind ?? "doc"]}>
      <PortalShell ws={ws} tab="specs" role={workspace.data?.role} side={<Link to={specListUrl(ws, repo, branch)}>All specs{doc && ` on ${doc.ref}`}</Link>}>
        <article className="doc">
          {loaded.error && <p className="error" role="alert">{loaded.error}</p>}
          {!doc && !loaded.error && <p className="loading">Loading…</p>}
          {doc && (
            <div className="eyebrow">
              {doc.kind === "story" && doc.spec
                ? <Link to={urlOf(doc.spec.path)}>{[doc.spec.id, doc.spec.title].filter(Boolean).join(" — ")}</Link>
                : doc.path}
            </div>
          )}
          {doc?.kind === "spec" && <SpecView doc={doc} urlOf={urlOf}>{text}</SpecView>}
          {doc?.kind === "story" && doc.story && at && <StoryView doc={doc} story={doc.story} urlOf={urlOf} at={at}>{text}</StoryView>}
          {doc?.kind === "doc" && text}
        </article>
      </PortalShell>
    </Screen>
  );
}
