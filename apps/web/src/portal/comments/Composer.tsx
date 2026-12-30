// The comment editor of SCR-COMMENT-PANEL: a new thread, a reply or an edit. US-H6.6/AC5: typing `@` lists who can be
// mentioned; the editor shows a mention as @Name and sends it as `@[<user id>]`. Calls: API-MENTION-SUGGEST.
import { MENTION } from "@beepost-hub/format";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { messageOf } from "../../util";
import { suggestMentions, type MentionPlace, type Mentionable } from "../api";

const SUGGEST_MS = 120;

/** The names the editor shows, each with its user's id. */
type Labels = ReadonlyMap<string, string>;

/** A user's name in the editor; numbered when another user's is the same. */
function labelFor(user: Mentionable, labels: Labels): string {
  const base = user.name.replace(/\s+/g, " ").trim() || user.email || "user";
  let label = base;
  for (let n = 2; labels.has(label) && labels.get(label) !== user.id; n++) label = `${base} (${n})`;
  return label;
}

function labelsOf(users: Mentionable[]): Labels {
  const labels = new Map<string, string>();
  for (const u of users) labels.set(labelFor(u, labels), u.id);
  return labels;
}

/** A stored comment as the editor shows it; a mention of an unknown user stays as it is stored. */
function toText(markdown: string, labels: Labels): string {
  const names = new Map([...labels].map(([label, id]) => [id, label]));
  return markdown.replace(MENTION, (mention: string, id: string) => (names.has(id) ? `@${names.get(id)}` : mention));
}

/** What the editor shows as it is stored: each picked @Name as its user's id. */
function toMarkdown(text: string, labels: Labels): string {
  if (!labels.size) return text;
  // The longest first: "Ana Ng" before "Ana".
  const names = [...labels.keys()].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.replace(new RegExp(`@(${names.join("|")})(?![\\p{L}\\p{N}_])`, "gu"), (_, label: string) => `@[${labels.get(label)}]`);
}

/** The `@…` being typed before the caret: where it starts and what follows it, one space at most ("@Ana N"). */
function askedAt(text: string, caret: number): { start: number; q: string } | undefined {
  const m = /(?:^|[\s(])@([^\s@]*(?: [^\s@]*)?)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, q: m[1] } : undefined;
}

export function Composer({ ws, at, label, action, text: stored = "", mentions = [], focusOn, children, onSubmit, onCancel }: {
  ws: string;
  /** The thread, or the page and visibility of a new one: who can be mentioned depends on it. */
  at: MentionPlace;
  label: string;
  action: string;
  /** The comment an edit starts from. */
  text?: string;
  mentions?: { id: string; name: string }[];
  /** The editor takes the focus each time this changes; undefined: it doesn't. */
  focusOn?: unknown;
  children?: ReactNode;
  /** Gets the Markdown to store; the text stays when it fails. */
  onSubmit(markdown: string): Promise<void>;
  onCancel?(): void;
}) {
  const [labels, setLabels] = useState(() => labelsOf(mentions));
  const [text, setText] = useState(() => toText(stored, labels));
  const [caret, setCaret] = useState<number>();
  const [users, setUsers] = useState<Mentionable[]>([]);
  const [active, setActive] = useState(0);
  /** The `@` whose list was closed, by a pick or Escape. */
  const [closed, setClosed] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const caretTo = useRef<number | undefined>(undefined);
  const list = useId();

  const typed = caret === undefined ? undefined : askedAt(text, caret);
  const asked = typed && typed.start !== closed ? typed : undefined;
  const q = asked?.q;
  const place = JSON.stringify(at);
  const shown = asked ? users : [];

  useEffect(() => {
    if (focusOn !== undefined) box.current?.focus();
  }, [focusOn]);

  useEffect(() => {
    if (!typed) setClosed(undefined);
  }, [!typed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q === undefined) {
      setUsers([]);
      return;
    }
    let live = true;
    const show = (found: Mentionable[]) => {
      if (!live) return;
      setUsers(found);
      setActive(0);
    };
    const timer = setTimeout(() => void suggestMentions(ws, JSON.parse(place) as MentionPlace, q).then(show, () => show([])), SUGGEST_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ws, place, q]);

  // After a pick the caret goes behind the name.
  useLayoutEffect(() => {
    if (caretTo.current === undefined) return;
    box.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = undefined;
  }, [text]);

  function pick(user: Mentionable) {
    if (!asked || caret === undefined) return;
    const name = labelFor(user, labels);
    const end = asked.start + name.length + 2;
    setLabels(new Map(labels).set(name, user.id));
    setText(`${text.slice(0, asked.start)}@${name} ${text.slice(caret)}`);
    setClosed(asked.start);
    setCaret(end);
    caretTo.current = end;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!asked || !shown.length) return;
    if (e.key === "ArrowDown") setActive((active + 1) % shown.length);
    else if (e.key === "ArrowUp") setActive((active + shown.length - 1) % shown.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(shown[active]);
    else if (e.key === "Escape") setClosed(asked.start);
    else return;
    e.preventDefault();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(toMarkdown(text, labels));
      setText("");
      setCaret(undefined);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cm-composer" onSubmit={(e) => void submit(e)}>
      <div className="cm-editor">
        <textarea
          ref={box}
          aria-label={label}
          placeholder={`${label}…`}
          rows={3}
          value={text}
          aria-autocomplete="list"
          aria-controls={shown.length ? list : undefined}
          aria-activedescendant={shown.length ? `${list}-${active}` : undefined}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onBlur={() => setCaret(undefined)}
          onKeyDown={onKeyDown}
        />
        {shown.length > 0 && (
          <ul className="cm-people" role="listbox" id={list} aria-label="People to mention">
            {shown.map((u, i) => (
              // The editor keeps the focus, so its caret stays where the name goes.
              <li key={u.id} id={`${list}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(u)}>
                {u.name || u.email}{u.name && u.email && <small className="muted"> {u.email}</small>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="inline">
        <button type="submit" className="btn primary small" disabled={busy || !text.trim()}>{action}</button>
        {onCancel && <button type="button" className="btn ghost small" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
