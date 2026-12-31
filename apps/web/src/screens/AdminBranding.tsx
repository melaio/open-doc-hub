// SCR-ADMIN-BRANDING — the hub's own logo and favicon (US-H10.3/AC3): an org admin uploads them, or removes them to go back to
// Open Doc Hub's. A workspace's own (SCR-WORKSPACE-SETTINGS) go first on its docs. (API-HUBBRAND-GET, API-HUBBRAND-SET)
import { useEffect, useState, type FormEvent } from "react";
import * as api from "../api";
import { useHubBrand } from "../brand";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";
import { ImageField } from "./ImageField";

export function AdminBranding() {
  const { user } = useSession();
  const admin = !!user?.admin;
  const hub = useHubBrand();
  const brand = useLoad<api.HubBrand | undefined>(() => (admin ? api.getHubBrand() : Promise.resolve(undefined)), [admin]);
  const [logo, setLogo] = useState("");
  const [favicon, setFavicon] = useState("");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!brand.data) return;
    setLogo(brand.data.logo ?? "");
    setFavicon(brand.data.favicon ?? "");
  }, [brand.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setSaved(false);
    try {
      await api.setHubBrand({ logo: logo || null, favicon: favicon || null });
      setSaved(true);
      brand.reload();
      hub.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const shown = error ?? brand.error;
  return (
    <Screen id="SCR-ADMIN-BRANDING">
      <Layout crumbs={[{ label: "Admin" }, { label: "Branding" }]}>
        <div className="head">
          <div>
            <h1>Branding</h1>
            <p className="muted">The logo and favicon of the whole hub, the sign-in page included. A workspace that has its own shows those on its docs.</p>
          </div>
        </div>
        {!admin ? (
          <p className="error" role="alert">Only an org admin changes the hub's branding.</p>
        ) : (
          <section className="section-card" aria-label="Hub branding">
            <div className="section-card-body">
              {shown && <p className="error small" role="alert">{shown}</p>}
              <form className="brand-form" onSubmit={(e) => void save(e)}>
                <ImageField kind="Logo" value={logo} onChange={setLogo} onError={setError} />
                <ImageField kind="Favicon" value={favicon} onChange={setFavicon} onError={setError} />
                <span className="inline">
                  <button className="btn primary" disabled={!brand.data}>Save branding</button>
                  {saved && <span className="ok small" role="status">Saved.</span>}
                </span>
              </form>
            </div>
          </section>
        )}
      </Layout>
    </Screen>
  );
}
