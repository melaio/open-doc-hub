// US-H10.2/AC3: SCR-WORKSPACE-SETTINGS's Branding section, for owners: the site name, brand colour and logo of the
// workspace's portal and public site (API-BRAND-GET, API-BRAND-SET). The logo is sent as an image data URL.
import { useEffect, useState, type FormEvent } from "react";
import * as api from "../api";
import { messageOf, useLoad } from "../util";

export const MAX_LOGO_BYTES = 100 * 1024;
const DEFAULT_COLOR = "#2b8861";

const dataUrlOf = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("could not read the file"));
    reader.readAsDataURL(file);
  });

export function BrandSettings({ ws }: { ws: string }) {
  const brand = useLoad(() => api.getBrand(ws), [ws]);
  const [title, setTitle] = useState("");
  const [color, setColor] = useState("");
  const [logo, setLogo] = useState("");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!brand.data) return;
    setTitle(brand.data.title ?? "");
    setColor(brand.data.color ?? "");
    setLogo(brand.data.logo ?? "");
  }, [brand.data]);

  async function pick(file: File) {
    setError(undefined);
    if (file.size > MAX_LOGO_BYTES) {
      setError("The logo must be 100 KB at most.");
      return;
    }
    try {
      setLogo(await dataUrlOf(file));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setSaved(false);
    try {
      await api.setBrand(ws, { title: title.trim() || null, color: color.trim() || null, logo: logo || null });
      setSaved(true);
      brand.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <section aria-label="Branding">
      <h2>Branding</h2>
      <p className="muted">The name, colour and logo of this workspace's docs portal and public site.</p>
      {(error ?? brand.error) && <p className="error small" role="alert">{error ?? brand.error}</p>}
      <form className="brand-form" onSubmit={(e) => void save(e)}>
        <label>
          <span>Site name</span>
          <input aria-label="Site name" value={title} maxLength={60} placeholder={ws} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span>Brand colour</span>
          <span className="inline">
            <input type="color" aria-label="Brand colour" value={/^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_COLOR} onChange={(e) => setColor(e.target.value)} />
            <input aria-label="Brand colour hex" placeholder={DEFAULT_COLOR} value={color} onChange={(e) => setColor(e.target.value)} />
            {color && <button type="button" className="btn small ghost" onClick={() => setColor("")}>Default colour</button>}
          </span>
        </label>
        <label>
          <span>Logo (PNG, JPEG, WebP or SVG, 100 KB at most)</span>
          <input type="file" aria-label="Logo file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); }} />
        </label>
        {logo && (
          <span className="inline">
            <img className="logo-img" src={logo} alt="Logo preview" />
            <button type="button" className="btn small ghost" onClick={() => setLogo("")}>Remove logo</button>
          </span>
        )}
        <span className="inline">
          <button className="btn primary" disabled={!brand.data}>Save branding</button>
          {saved && <span className="ok small" role="status">Saved.</span>}
        </span>
      </form>
    </section>
  );
}
