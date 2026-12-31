// The web UI (US-H1.6): apps/web's build, served from the hub's own origin, so the screens call the API without CORS.
// A file of the build is sent as it is; any other path outside /api/ is a screen of the single-page app (index.html).
// US-H5.4/AC1: a public site's page (`/<site>/<page>`) gets index.html with its title and description in the head, or
// a 404 with the plain index.html for a private or missing one (SCR-PUBLIC-DOCS then shows it as not found).
// US-H5.5: the head also carries the page's canonical URL (AC4), and an old site or page URL answers 301 (AC3).
// US-H12.1: and its language with its alternates (AC5); `/<site>` of a site with languages answers 302 to the browser's (AC6).
// US-H12.2: and its Open Graph tags (AC8), and #root holds the page's text until the web UI replaces it.
// US-H12.5: on a site's own domain index.html names the site, so the web UI shows that site only.
import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyPluginAsync } from "fastify";
import { HubError } from "../storage/errors";
import { isSitePath, ownSite, PUBLIC_CACHE, type PublicSite, type SiteHead } from "./public";

const isFile = async (abs: string): Promise<boolean> => (await stat(abs).catch(() => undefined))?.isFile() ?? false;
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * index.html with the page's title, description, canonical link, Open Graph tags and alternates (escaped) in place of its
 * own title, with the page's language on <html> and its text in #root.
 */
export function withHead(html: string, head: SiteHead): string {
  const { lang } = head;
  if (lang) html = html.replace(/<html\b[^>]*>/i, (tag) => tag.replace(/\slang="[^"]*"/i, "").replace(/^<html/i, () => `<html lang="${esc(lang)}"`));
  const tags = [
    `<title>${esc(head.title)}</title>`,
    `<meta name="description" content="${esc(head.description)}" />`,
    `<link rel="canonical" href="${esc(head.canonical)}" />`,
    `<meta property="og:title" content="${esc(head.title)}" />`,
    `<meta property="og:description" content="${esc(head.description)}" />`,
    `<meta property="og:url" content="${esc(head.canonical)}" />`,
    ...(head.alternates ?? []).map((a) => `<link rel="alternate" hreflang="${esc(a.lang)}" href="${esc(a.url)}" />`),
  ].join("\n    ");
  html = /<title>[^<]*<\/title>/i.test(html) ? html.replace(/<title>[^<]*<\/title>/i, () => tags) : html.replace(/<head>/i, () => `<head>${tags}`);
  return html.replace(/(<div id="root">)(<\/div>)/i, (_, open: string, close: string) => `${open}${head.body}${close}`);
}

/** US-H12.5: index.html for a site's own domain (apps/web/src/App.tsx reads the tag); "" when the site isn't public. */
const forSite = (html: string, site: string): string => html.replace(/<head>/i, () => `<head><meta name="hub-site" content="${esc(site)}" />`);

export const webRoutes: FastifyPluginAsync<{ dir?: string; site?: PublicSite }> = async (app, { dir, site }) => {
  const root = dir && (await isFile(resolve(dir, "index.html"))) ? resolve(dir) : undefined;
  if (root) await app.register(fastifyStatic, { root, serve: false, cacheControl: false });

  // API-WEB-STATIC — a file of the build, else index.html (the app's own paths, e.g. /w/<ws>/c/<col>/n/<file>.json);
  // 404 under /api/, for a missing asset, and when the hub has no build
  app.get<{ Params: { "*": string } }>("/*", { config: { apiId: "API-WEB-STATIC" } }, async (req, reply) => {
    const path = req.params["*"] ?? "";
    if (path === "api" || path.startsWith("api/")) throw new HubError(404, `no endpoint GET /${path}`);
    if (!root) throw new HubError(404, "this hub serves no web UI: build apps/web or set HUB_WEB_DIR");
    const abs = resolve(root, path);
    if (path && abs.startsWith(root + sep) && (await isFile(abs))) {
      reply.header("cache-control", path.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache");
      return reply.sendFile(path);
    }
    if (path.startsWith("assets/")) throw new HubError(404, `no file /${path}`);
    if (site && isSitePath(path)) {
      const wait = site.limit.take(req.ip);
      if (wait) return reply.code(429).header("retry-after", String(wait)).send({ error: `too many requests: try again in ${wait} s` });
      const own = ownSite(req);
      const head = await site.head(path, `${req.protocol}://${req.host}`, req.headers["accept-language"], own);
      if (head && "redirect" in head) {
        const q = req.url.indexOf("?");
        if (head.byLanguage) reply.header("vary", "Accept-Language");
        return reply.code(head.byLanguage ? 302 : 301).header("location", `${head.redirect}${q < 0 ? "" : req.url.slice(q)}`).header("cache-control", head.away ? "no-store" : PUBLIC_CACHE).send();
      }
      const html = await readFile(resolve(root, "index.html"), "utf8");
      reply.type("text/html; charset=utf-8");
      if (!head) {
        // A private site's domain doesn't tell its name.
        const page = own === undefined ? html : forSite(html, await site.siteOf(own, own).then(() => own, () => ""));
        return reply.code(404).header("cache-control", "no-cache").send(page);
      }
      return reply.header("cache-control", PUBLIC_CACHE).send(withHead(own === undefined ? html : forSite(html, own), head));
    }
    reply.header("cache-control", "no-cache");
    return reply.sendFile("index.html");
  });
};
