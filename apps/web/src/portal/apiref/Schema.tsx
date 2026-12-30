// A schema as the endpoint page shows it (US-H2.3/AC3): an object's fields as a nested list, each with its type, a
// `required` mark, its description, values, default and constraints; an array's item fields; a oneOf / anyOf's options.
// The server has already expanded the $refs; a $ref inside itself is named, not expanded again.
// Styled after Algolia's (Mintlify) reference pages: pills on the field's line, child fields folded behind a toggle.
import { useState } from "react";
import { ChevronRightIcon } from "../../Icon";
import { CodeBlock } from "../code/CodeBlock";
import type { ParamDoc, SchemaNode } from "./api";

const show = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v) ?? "");
const choiceName = (n: SchemaNode): string => n.title ?? n.ref ?? n.label;

/** Whether there is anything below the node's own line. */
const hasChildren = (n: SchemaNode): boolean =>
  !!(n.circular || n.properties?.length || n.oneOf?.length || n.anyOf?.length || (n.items && hasChildren(n.items)) || (n.additional && hasChildren(n.additional)));

export function SchemaView({ node }: { node: SchemaNode }) {
  if (node.circular) return <p className="muted small">↻ {node.ref ?? node.label}: as above</p>;
  const choices = node.oneOf ?? node.anyOf;
  return (
    <>
      {!!node.properties?.length && (
        <ul className="schema">
          {node.properties.map((p) => <Field key={p.name} name={p.name ?? ""} node={p} required={p.required} />)}
        </ul>
      )}
      {node.items && hasChildren(node.items) && (
        <div className="schema-sub">
          <div className="muted small">Each item: {node.items.label}</div>
          <SchemaView node={node.items} />
        </div>
      )}
      {node.additional && hasChildren(node.additional) && (
        <div className="schema-sub">
          <div className="muted small">Any other key: {node.additional.label}</div>
          <SchemaView node={node.additional} />
        </div>
      )}
      {!!choices?.length && (
        <div className="schema-sub choices">
          <div className="muted small">{node.oneOf ? "One of" : "Any of"}</div>
          {choices.map((c, i) => (
            <div className="choice" key={i}>
              <div className="choice-name">{choiceName(c)}</div>
              {c.description && <div className="field-desc">{c.description}</div>}
              <SchemaView node={c} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** What the fold below a field holds: a oneOf / anyOf alone is a list of options, anything else child attributes. */
const kidsLabel = (n: SchemaNode): string =>
  (n.oneOf?.length || n.anyOf?.length) && !n.properties?.length && !n.items && !n.additional ? "options" : "child attributes";

export function Field({ name, node, required, about }: { name: string; node: SchemaNode; required?: boolean; about?: string }) {
  const description = about ?? node.description;
  const [open, setOpen] = useState(false);
  return (
    <li className="field">
      <div className="field-head">
        <code className="field-name">{name}</code>
        <span className="field-type">{node.label}</span>
        {node.default !== undefined && <span className="tag">default: {show(node.default)}</span>}
        {required && <span className="req">required</span>}
        {node.readOnly && <span className="tag">read-only</span>}
        {node.writeOnly && <span className="tag">write-only</span>}
        {node.deprecated && <span className="tag dep">deprecated</span>}
      </div>
      {description && <div className="field-desc">{description}</div>}
      {!!node.enum?.length && (
        <div className="field-meta"><span>Available options:</span>{node.enum.map((v, i) => <code key={i}>{show(v)}</code>)}</div>
      )}
      {node.example !== undefined && (node.example === null || typeof node.example !== "object") && (
        <div className="field-meta"><span>Example:</span><code>{show(node.example)}</code></div>
      )}
      {!!node.constraints?.length && <div className="field-meta">{node.constraints.map((c, i) => <span key={i} className="tag">{c}</span>)}</div>}
      {hasChildren(node) && (
        <div className={`kids${open ? " open" : ""}`}>
          <button type="button" className="kids-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <ChevronRightIcon className="icon chev" />{open ? "Hide" : "Show"} {kidsLabel(node)}
          </button>
          {open && <div className="kids-body"><SchemaView node={node} /></div>}
        </div>
      )}
    </li>
  );
}

export function ParamList({ params }: { params: ParamDoc[] }) {
  return (
    <ul className="schema">
      {params.map((p) => <Field key={`${p.in}:${p.name}`} name={p.name} node={{ ...p.schema, ...(p.deprecated ? { deprecated: true } : {}) }} required={p.required} about={p.description} />)}
    </ul>
  );
}

/** A request body's or a response's schema: its type line, its fields, then its example. */
export function Payload({ schema, example }: { schema?: SchemaNode; example?: unknown }) {
  return (
    <>
      {schema && <p className="mono small">{schema.label}</p>}
      {schema && <SchemaView node={schema} />}
      {example !== undefined && (
        <details className="example">
          <summary>Example</summary>
          {typeof example === "string" ? <CodeBlock code={example} /> : <CodeBlock code={JSON.stringify(example, null, 2) ?? ""} lang="json" />}
        </details>
      )}
    </>
  );
}
