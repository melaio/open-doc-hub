// US-H10.2/AC4: a workspace's brand on its portal and public site: the colour as CSS variables on `.portal` (portal.css
// derives the darker and softer shades), the text on it black or white by its lightness, and the logo and name.
// US-H10.3: the hub's own logo and favicon (API-HUBBRAND-GET), on every screen; a workspace's go first on its docs.
import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { getHubBrand, type Brand, type HubBrand } from "./api";
import { MelaioLogo } from "./MelaioLogo";
import { useLoad } from "./util";

interface HubBrandState {
  brand: HubBrand | null;
  /** Asks the hub again, after SCR-ADMIN-BRANDING saved. */
  reload(): void;
  /** The favicon of the workspace whose docs are shown; null: the hub's. */
  setSiteIcon(icon: string | null): void;
}

const HubBrandContext = createContext<HubBrandState>({ brand: null, reload() {}, setSiteIcon() {} });
export const useHubBrand = (): HubBrandState => useContext(HubBrandContext);

/** Points index.html's icon link at `icon` (an image data URL), else at the default favicon. */
function showFavicon(icon: string | null) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.append(link);
  }
  // A browser skips an icon whose type isn't the image's.
  link.type = icon ? icon.slice("data:".length, icon.indexOf(";")) : "image/svg+xml";
  link.href = icon ?? "/favicon.svg";
}

/** Loads the hub's brand once for the app and keeps the tab's favicon: the open docs' own, else the hub's, else the default. */
export function HubBrandProvider({ children }: { children: ReactNode }) {
  const { data, reload } = useLoad(() => getHubBrand().catch(() => null), []);
  const [siteIcon, setSiteIcon] = useState<string | null>(null);
  const icon = siteIcon || data?.favicon || null;
  useEffect(() => showFavicon(icon), [icon]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo<HubBrandState>(() => ({ brand: data ?? null, reload, setSiteIcon }), [data]);
  return <HubBrandContext.Provider value={value}>{children}</HubBrandContext.Provider>;
}

/** Shows a workspace's favicon while its docs are open. */
export function useSiteFavicon(icon: string | null | undefined): void {
  const { setSiteIcon } = useHubBrand();
  useEffect(() => {
    setSiteIcon(icon ?? null);
    return () => setSiteIcon(null);
  }, [icon, setSiteIcon]);
}

/** The hub's logo, else Melaio's mark with `className`. */
export function HubMark({ className }: { className: string }) {
  const { brand } = useHubBrand();
  return brand?.logo ? <img className="logo-img" src={brand.logo} alt="" /> : <MelaioLogo className={className} />;
}

/** The `.portal` class and style for a brand colour; nothing for the hub's default. */
export function brandProps(brand: Brand | null | undefined): { className: string; style?: CSSProperties } {
  const color = brand?.color;
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return { className: "portal" };
  const n = parseInt(color.slice(1), 16);
  const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.6;
  return { className: "portal branded", style: { "--ws-brand": color, "--on-brand": light ? "#0d1117" : "#ffffff" } as CSSProperties };
}

/** The top bar's logo and name: the workspace's own, else the hub's logo and `fallback`. */
export function BrandMark({ brand, fallback }: { brand: Brand | null | undefined; fallback: string }) {
  return (
    <>
      {brand?.logo ? <img className="logo-img" src={brand.logo} alt="" /> : <HubMark className="logo-mark" />}
      {brand?.title || fallback}
    </>
  );
}
