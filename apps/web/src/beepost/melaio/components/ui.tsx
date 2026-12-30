// Hub stand-in for the two pieces of Melaio's components/ui.tsx Beepost uses: Md (the hub's sanitised Markdown) and Seg.
import type { ReactNode } from "react";
import { Markdown } from "../../../Markdown";

export function Md({ text }: { text: string; linkFiles?: boolean; foldCode?: boolean; copy?: boolean; streaming?: boolean }) {
  return <div className="md"><Markdown text={text} /></div>;
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: ReactNode; title?: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => <button type="button" key={o.v} disabled={o.disabled} className={o.v === value ? "on" : ""} title={o.title} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}
