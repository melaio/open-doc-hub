// US-H10.2/AC4: a workspace's brand on its portal and public site: the colour as CSS variables on `.portal` (portal.css
// derives the darker and softer shades), the text on it black or white by its lightness, and the logo and name.
import type { CSSProperties } from "react";
import type { Brand } from "./api";
import { MelaioLogo } from "./MelaioLogo";

/** The `.portal` class and style for a brand colour; nothing for the hub's default. */
export function brandProps(brand: Brand | null | undefined): { className: string; style?: CSSProperties } {
  const color = brand?.color;
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return { className: "portal" };
  const n = parseInt(color.slice(1), 16);
  const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.6;
  return { className: "portal branded", style: { "--ws-brand": color, "--on-brand": light ? "#0d1117" : "#ffffff" } as CSSProperties };
}

/** The top bar's logo and name: the workspace's own, else Melaio's mark and `fallback`. */
export function BrandMark({ brand, fallback }: { brand: Brand | null | undefined; fallback: string }) {
  return (
    <>
      {brand?.logo ? <img className="logo-img" src={brand.logo} alt="" /> : <MelaioLogo className="logo-mark" />}
      {brand?.title || fallback}
    </>
  );
}
