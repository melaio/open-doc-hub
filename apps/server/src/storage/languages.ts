// US-H12.1: a public site's languages, read from its guide tree as a visitor sees it, so nothing private shows. A
// language is a top folder named by a language tag (`en`, `vi`, `pt-br`), when there are at least two; pages with the
// same path below their language folder are translations of each other.
import { pagesOf, type GuideNode } from "./guides";

/** tag: the folder's name; name: the language's name in that language; first: the guide path of its first page. */
export interface Language { tag: string; name: string; first: string }

const TAG = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

/** The name of language `tag` in that language; undefined for a word that is no language (`sdk`, `faq`). */
function nameOf(tag: string): string | undefined {
  // Without the language's own data its name would come in the server's language: `new` as "Newari".
  if (!TAG.test(tag) || !Intl.DisplayNames.supportedLocalesOf([tag]).length) return undefined;
  return new Intl.DisplayNames([tag], { type: "language", fallback: "none" }).of(tag);
}

/** AC1: the languages of a public guide tree, in its order; none with fewer than two. */
export function languagesOf(tree: GuideNode[]): Language[] {
  const found = tree.flatMap((n): Language[] => {
    const name = n.kind === "group" ? nameOf(n.path) : undefined;
    const first = name && pagesOf([n])[0]?.path;
    return name && first ? [{ tag: n.path, name, first }] : [];
  });
  return found.length > 1 ? found : [];
}

/** AC5: guide page `path` itself and its translations among the public `pages`; none for a page in no language. */
export function translationsOf(languages: Language[], pages: ReadonlySet<string>, path: string): { tag: string; path: string }[] {
  const own = languages.find((l) => path.startsWith(`${l.tag}/`));
  if (!own) return [];
  const rest = path.slice(own.tag.length);
  return languages.map(({ tag }) => ({ tag, path: `${tag}${rest}` })).filter((t) => pages.has(t.path));
}

/** AC6: the first language of an Accept-Language header that the site has (`en-US` finds `en`), else the site's first. */
export function preferredLanguage(languages: Language[], accept = ""): Language | undefined {
  const wanted = accept.toLowerCase().split(",").map((part) => {
    const [range = "", ...params] = part.split(";").map((s) => s.trim());
    const q = params.find((p) => p.startsWith("q="));
    return { range, q: q ? Number(q.slice(2)) : 1 };
  }).filter((w) => w.range && w.q > 0).sort((a, b) => b.q - a.q);
  const primary = (tag: string) => tag.toLowerCase().split("-")[0];
  for (const { range } of wanted) {
    const found = languages.find((l) => l.tag.toLowerCase() === range) ?? languages.find((l) => primary(l.tag) === primary(range));
    if (found) return found;
  }
  return languages[0];
}
