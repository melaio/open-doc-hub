// Code samples of an endpoint (US-H2.3/AC4): cURL, JavaScript, Python and Go, built on the server from the request the
// operation's notebook starts with ({{baseUrl}}, its auth, the example body), in a panel beside the page with a copy
// button per language; under it, the responses' examples, one tab per status.
import { useState } from "react";
import { CodeBody, CopyButton } from "../code/CodeBlock";
import type { CodeSamples, ResponseDoc } from "./api";

/** Each sample: its key, its tab and the language its colours come from. */
const SAMPLES: [keyof CodeSamples, string, string][] = [["curl", "cURL", "shell"], ["javascript", "JavaScript", "javascript"], ["python", "Python", "python"], ["go", "Go", "go"]];

export function Samples({ samples }: { samples: CodeSamples }) {
  const [tab, setTab] = useState<keyof CodeSamples>("curl");
  const current = SAMPLES.find(([k]) => k === tab)?.[1] ?? "";
  return (
    <section className="cb samples" aria-label="Code samples">
      <div className="cb-head">
        <div role="tablist" aria-label="Language" className="cb-tabs">
          {SAMPLES.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`cb-tab${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
        {/* One copy button in the head, as on the response examples: it copies the language shown. */}
        <div className="cb-tools"><CopyButton text={samples[tab]} what={current} /></div>
      </div>
      {SAMPLES.map(([k, label, lang]) => (
        <div key={k} role="tabpanel" aria-label={label} hidden={tab !== k}>
          <CodeBody code={samples[k]} lang={lang} />
        </div>
      ))}
    </section>
  );
}

const exampleText = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? "");

/** The examples of the responses that declare one, one tab per status; nothing when none does. */
export function ResponseExamples({ responses }: { responses: ResponseDoc[] }) {
  const shown = responses.filter((r) => r.example !== undefined);
  const [at, setAt] = useState(0);
  const r = shown[Math.min(at, shown.length - 1)];
  if (!r) return null;
  const text = exampleText(r.example);
  return (
    <section className="cb" aria-label="Response examples">
      <div className="cb-head">
        <div role="tablist" aria-label="Response status" className="cb-tabs">
          {shown.map((x, i) => (
            <button key={x.status} type="button" role="tab" aria-selected={x === r} className={`cb-tab st-tab${x === r ? " on" : ""}`} title={x.description} onClick={() => setAt(i)}>{x.status}</button>
          ))}
        </div>
        <div className="cb-tools"><CopyButton text={text} what={`the ${r.status} example`} /></div>
      </div>
      <CodeBody code={text} lang={typeof r.example === "string" ? undefined : "json"} />
    </section>
  );
}
