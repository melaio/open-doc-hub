// US-H11.5/AC5: a spec repository's branch rules on SCR-MANAGE-SPECREPOS. An owner edits them and sees the open pull requests
// the rule being edited would match before saving; the other members read them.
// (API-SPECRULE-LIST, API-SPECRULE-SET, API-SPECRULE-PREVIEW)
import { useEffect, useState } from "react";
import { getSpecRules, previewSpecRule, setSpecRules, type SpecRule, type SpecRulePreview } from "../specs/api";
import { ruleText } from "../specs/links";
import { messageOf, useLoad } from "../util";

/** How long typing rests before the forge is asked. */
const PREVIEW_MS = 300;

function Preview({ ws, repo, rule, n }: { ws: string; repo: string; rule: SpecRule; n: number }) {
  const [state, setState] = useState<{ found?: SpecRulePreview; error?: string }>({});
  const source = rule.source.trim(), target = rule.target.trim();
  useEffect(() => {
    setState({});
    if (!source || !target) return;
    let live = true;
    const timer = setTimeout(() => {
      previewSpecRule(ws, repo, { source, target }).then(
        (found) => { if (live) setState({ found }); },
        (e: unknown) => { if (live) setState({ error: messageOf(e) }); },
      );
    }, PREVIEW_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ws, repo, source, target]);

  const { found, error } = state;
  if (!source || !target) return <p className="muted small">Fill in both branches to see what the rule matches.</p>;
  if (error) return <p className="error small" role="alert">{error}</p>;
  if (!found) return <p className="muted small">Looking for pull requests…</p>;
  if (found.unavailable) return <p className="muted small">{found.unavailable.message}</p>;
  if (!found.pulls.length) return <p className="muted small">No open pull request matches this rule.</p>;
  return (
    <ul className="small rule-preview" aria-label={`Open pull requests rule ${n} matches`}>
      {found.pulls.map((p) => (
        <li key={p.number}>{`#${p.number} ${p.title} (${p.source} → ${p.target})${p.specs.length ? "" : " · changes no specs"}`}</li>
      ))}
    </ul>
  );
}

function Editor({ ws, repo, initial }: { ws: string; repo: string; initial: SpecRule[] }) {
  const [saved, setSaved] = useState(initial);
  const [rules, setRules] = useState(initial);
  /** The rule being edited: its preview shows. */
  const [current, setCurrent] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const change = (i: number, patch: Partial<SpecRule>) => {
    setRules(rules.map((r, at) => (at === i ? { ...r, ...patch } : r)));
    setCurrent(i);
  };

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const answer = await setSpecRules(ws, repo, rules);
      setSaved(answer.rules);
      setRules(answer.rules);
      setCurrent(undefined);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="spec-rules" disabled={busy}>
      <legend>Branch rules</legend>
      <p className="muted small">
        The pull request list shows those that match a rule; <code>*</code> matches any text, <code>/</code> too. Without a rule it shows every one that changes <code>specs/</code>.
      </p>
      {rules.map((r, i) => (
        <div key={i} className="rule-row">
          <div className="rule-inputs">
            <input aria-label={`Source branch of rule ${i + 1}`} placeholder="spec/*" value={r.source} onChange={(e) => change(i, { source: e.target.value })} />
            <span className="rule-arrow" aria-hidden="true">→</span>
            <input aria-label={`Target branch of rule ${i + 1}`} placeholder="feature/*" value={r.target} onChange={(e) => change(i, { target: e.target.value })} />
            <button
              type="button" className="btn small" aria-label={`Remove rule ${i + 1}`}
              onClick={() => {
                setRules(rules.filter((_, at) => at !== i));
                setCurrent(undefined);
              }}
            >
              Remove
            </button>
          </div>
          {current === i && <Preview ws={ws} repo={repo} rule={r} n={i + 1} />}
        </div>
      ))}
      <div className="inline">
        <button type="button" className="btn small" onClick={() => { setRules([...rules, { source: "", target: "" }]); setCurrent(rules.length); }}>Add a rule</button>
        <button
          type="button" className="btn small primary" onClick={() => void save()}
          disabled={rules.some((r) => !r.source.trim() || !r.target.trim()) || JSON.stringify(rules) === JSON.stringify(saved)}
        >
          Save rules
        </button>
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
    </fieldset>
  );
}

export function SpecRules({ ws, repo, owner }: { ws: string; repo: string; owner: boolean }) {
  const loaded = useLoad(() => getSpecRules(ws, repo), [ws, repo]);
  if (loaded.error) return <p className="error small" role="alert">{loaded.error}</p>;
  if (!loaded.data) return null;
  const { rules } = loaded.data;
  if (owner) return <Editor ws={ws} repo={repo} initial={rules} />;
  return (
    <div className="sub-card">
      <h3>Branch rules</h3>
      {rules.length ? <ul className="rule-preview">{rules.map((r, i) => <li key={i}><code>{ruleText(r)}</code></li>)}</ul>
        : <p className="muted small">None: every open pull request that changes <code>specs/</code> is listed.</p>}
    </div>
  );
}
