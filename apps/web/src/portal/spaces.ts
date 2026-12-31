// The spaces of a site written in several languages: when every top-level folder is a language (en, vi, pt-BR…), each
// folder inside a language is a space with its own tab and sidebar. Any other site keeps its one Guides tab.
import type { GuideGroup, GuideNode } from "./api";
import { firstPage } from "./SideTree";

/** A language's own name (Tiếng Việt) from a folder named by its code; undefined for any other folder. */
function languageName(folder: string): string | undefined {
  if (!/^[a-z]{2}(-[a-z]{2}|-[a-z]{4})?$/i.test(folder)) return undefined;
  if (!new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(folder)) return undefined;
  return new Intl.DisplayNames([folder], { type: "language" }).of(folder);
}

export interface Spaces {
  /** The folder of the language being read. */
  language: GuideGroup;
  /** Its home page. */
  home?: string;
  /** The other languages, each with the page that matches the one being read. */
  others: { code: string; name: string; page: string }[];
  tabs: { id: string; label: string; page: string }[];
  /** The space being read; undefined on the language's home page. */
  current?: string;
  /** Its folder. */
  space?: GuideGroup;
  /** The sidebar: the pages of the space, or all of the language on its home page. */
  side: GuideNode[];
}

const entry = (g: GuideGroup): string | undefined => g.page ?? firstPage(g.children);

/** Every page of the tree, by path: `pages` for a tree that comes without them. */
export function pagesIn(nodes: GuideNode[]): Record<string, string> {
  const pages: Record<string, string> = {};
  const walk = (list: GuideNode[]) => {
    for (const n of list) {
      const page = n.kind === "page" ? n.path : n.page;
      if (page !== undefined) pages[page] = page;
      if (n.kind === "group") walk(n.children);
    }
  };
  walk(nodes);
  return pages;
}

/** `path`: the page being read. `pages`: every page there is, by path. */
export function spacesOf(guides: GuideNode[], path: string, pages: Record<string, string>): Spaces | undefined {
  const languages: { group: GuideGroup; name: string }[] = [];
  for (const n of guides) {
    const name = n.kind === "group" ? languageName(n.path) : undefined;
    if (n.kind !== "group" || !name) return undefined;
    languages.push({ group: n, name });
  }
  if (languages.length < 2) return undefined;

  const language = (languages.find((l) => path === l.group.path || path.startsWith(`${l.group.path}/`)) ?? languages[0]!).group;
  const groups = language.children.filter((n): n is GuideGroup => n.kind === "group");
  const space = groups.find((g) => path === g.path || path.startsWith(`${g.path}/`));

  /** The same page in another language, else the start of the same space, else that language's home. */
  const matching = (other: GuideGroup): string | undefined => {
    const inOther = (p: string) => `${other.path}${p.slice(language.path.length)}`;
    if (path.startsWith(`${language.path}/`) && pages[inOther(path)]) return inOther(path);
    const same = space && other.children.find((n) => n.path === inOther(space.path));
    return (same?.kind === "group" ? entry(same) : undefined) ?? entry(other);
  };

  return {
    language,
    home: entry(language),
    others: languages.filter((l) => l.group !== language).flatMap(({ group, name }) => {
      const page = matching(group);
      return page ? [{ code: group.path, name, page }] : [];
    }),
    tabs: groups.flatMap((g) => {
      const page = entry(g);
      return page ? [{ id: g.path, label: g.title, page }] : [];
    }),
    current: space?.path,
    space,
    side: space
      ? [...(space.page !== undefined ? [{ kind: "page" as const, path: space.page, title: space.title }] : []), ...space.children]
      : language.children,
  };
}
