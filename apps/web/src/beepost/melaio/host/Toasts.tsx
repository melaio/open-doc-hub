// The toasts of the hub's useApp shim (../store/app): each goes after its time (4 s, 8 s for an error) or on ×.
import { useEffect } from "react";
import { useApp, type Toast } from "../store/app";

function One({ t }: { t: Toast }) {
  const dismiss = useApp((s) => s.dismiss);
  useEffect(() => {
    const timer = setTimeout(() => dismiss(t.id), t.ms ?? (t.error ? 8000 : 4000));
    return () => clearTimeout(timer);
  }, [t, dismiss]);
  return (
    <div className={"hub-toast" + (t.error ? " error" : "")} role={t.error ? "alert" : "status"}>
      <span>{t.msg}</span>
      {t.actions?.map((a) => (
        <button key={a.label} type="button" className="btn ghost small" onClick={() => { a.run(); dismiss(t.id); }}>{a.label}</button>
      ))}
      <button type="button" className="btn ghost small" aria-label="Dismiss" onClick={() => dismiss(t.id)}>×</button>
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  if (!toasts.length) return null;
  return <div className="hub-toasts">{toasts.map((t) => <One key={t.id} t={t} />)}</div>;
}
