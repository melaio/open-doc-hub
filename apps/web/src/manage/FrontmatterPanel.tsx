// The frontmatter panel of SCR-MANAGE-CONTENT (US-H7.2/AC2): a page's title and order, set in its text by ODF's
// setFrontmatter, which leaves every other key and the body as they are.
import { useEffect, useMemo, useState } from "react";
import { parseFrontmatter, setFrontmatter, type FrontmatterPatch } from "@beepost-hub/odf/frontmatter";
import { messageOf } from "../util";

export function FrontmatterPanel({ text, readOnly, onChange }: { text: string; readOnly: boolean; onChange(text: string): void }) {
  const { data, keys, valid } = useMemo(() => parseFrontmatter(text), [text]);
  const title = keys.title ?? (typeof data.title === "string" ? data.title : "");
  // What is typed, which may not be a number yet.
  const [order, setOrder] = useState(String(keys.order ?? ""));
  const [error, setError] = useState<string>();

  useEffect(() => {
    setOrder((typed) => (typed !== "" && Number(typed) === keys.order ? typed : String(keys.order ?? "")));
  }, [keys.order]);

  function set(patch: FrontmatterPatch) {
    try {
      onChange(setFrontmatter(text, patch));
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const disabled = readOnly || !valid;
  return (
    <div className="card fm-panel">
      <label>Title<input value={title} disabled={disabled} onChange={(e) => set({ title: e.target.value })} /></label>
      <label>
        Order
        <input
          type="number"
          step="any"
          value={order}
          disabled={disabled}
          onChange={(e) => {
            setOrder(e.target.value);
            if (e.target.value !== "") set({ order: Number(e.target.value) });
          }}
          onBlur={() => setOrder(String(keys.order ?? ""))}
        />
      </label>
      {order === "" && keys.order !== undefined && <p className="muted small">To remove the order, delete its line in the text.</p>}
      {!valid && <p className="error" role="alert">The frontmatter is not valid YAML: fix it in the text.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
