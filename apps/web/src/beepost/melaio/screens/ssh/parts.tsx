// Hub stand-in for the parts of Melaio's screens/ssh/parts.tsx Beepost uses: Dialog, ErrLine, DeleteButton (no
// Keychain note: the hub keeps no secret in the browser).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../components/Icon";

/** A modal form: Esc and a click outside cancel. */
export function Dialog({ title, sub, wide, onClose, onSubmit, foot, children, className }: { title: ReactNode; sub?: ReactNode; wide?: boolean; onClose(): void; onSubmit?(): void; foot: ReactNode; children: ReactNode; plain?: boolean; className?: string }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const f = form.current;
    if (f && !f.contains(document.activeElement)) f.focus();
  }, []);
  return (
    <div className="overlay" onMouseDown={(x) => x.target === x.currentTarget && onClose()} onKeyDown={(x) => { if (x.key === "Escape") { x.stopPropagation(); onClose(); } }}>
      <form ref={form} tabIndex={-1} className={"dialog vault-dialog" + (wide ? " wide" : "") + (className ? " " + className : "")} onSubmit={(x) => { x.preventDefault(); onSubmit?.(); }}>
        <div className="dh">{title}</div>
        {sub && <div className="dsub">{sub}</div>}
        <div className="db">{children}</div>
        <div className="df">{foot}</div>
      </form>
    </div>
  );
}

export function ErrLine({ err }: { err?: string }) {
  return err ? <div className="vault-err"><Icon name="alert" size={13} /><span>{err}</span></div> : null;
}

/** A button that asks once more ("Delete?") before it acts. */
export function DeleteButton({ onDelete, what, note }: { onDelete(): void; what: string; note?: string }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 3000);
    return () => clearTimeout(t);
  }, [sure]);
  const used = note?.match(/^used by (\d+)/)?.[1];
  return (
    <button type="button" className={"btn sm" + (sure ? " danger" : " ghost icon")} title={sure ? `Click again to delete ${what}${note ? " — " + note : ""}` : `Delete ${what}`}
      onClick={(e) => { e.stopPropagation(); if (sure) { setSure(false); onDelete(); } else setSure(true); }}>
      {sure ? (used ? `Delete? Used by ${used}` : "Delete?") : <Icon name="trash" size={12} />}
    </button>
  );
}
