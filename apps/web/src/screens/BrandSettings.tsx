// US-H10.2/AC3: SCR-WORKSPACE-SETTINGS's Branding section, for owners: the site name, brand colour, logo and favicon
// (US-H10.3/AC4) of the workspace's portal and public site (API-BRAND-GET, API-BRAND-SET). Images are sent as data URLs.
import { useEffect, useState, type FormEvent } from "react";
import * as api from "../api";
import { messageOf, useLoad } from "../util";
import { ImageField } from "./ImageField";

const DEFAULT_COLOR = "#2b8861";

export function BrandSettings({ ws }: { ws: string }) {
  const brand = useLoad(() => api.getBrand(ws), [ws]);
  const [title, setTitle] = useState("");
  const [color, setColor] = useState("");
  const [logo, setLogo] = useState("");
  const [favicon, setFavicon] = useState("");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!brand.data) return;
    setTitle(brand.data.title ?? "");
    setColor(brand.data.color ?? "");
    setLogo(brand.data.logo ?? "");
    setFavicon(brand.data.favicon ?? "");
  }, [brand.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setSaved(false);
    try {
      await api.setBrand(ws, { title: title.trim() || null, color: color.trim() || null, logo: logo || null, favicon: favicon || null });
      setSaved(true);
      brand.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <section className="section-card" aria-label="Branding">
      <div className="section-card-head">
        <div>
          <h2>Branding</h2>
          <p>The name, colour, logo and favicon of this workspace's docs portal and public site. Without its own logo or favicon, it shows the hub's.</p>
        </div>
      </div>
      <div className="section-card-body">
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
          <ImageField kind="Logo" value={logo} onChange={setLogo} onError={setError} />
          <ImageField kind="Favicon" value={favicon} onChange={setFavicon} onError={setError} />
          <span className="inline">
            <button className="btn primary" disabled={!brand.data}>Save branding</button>
            {saved && <span className="ok small" role="status">Saved.</span>}
          </span>
        </form>
      </div>
    </section>
  );
}
