// Names for new files: rules 7.3, 7.4 and 7.6 of standard/odf/v1.md. These functions give paths; the caller writes the
// files.
import { posix } from "node:path";
import { OdfError } from "./errors";
import { indexOf } from "./links";
import type { Tree } from "./read";
import { slugify } from "./slug";

const inFolder = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

/** The folder a file is in; `""` is the root. */
function folderOf(path: string): string {
  const folder = posix.dirname(path.normalize("NFC"));
  return folder === "." ? "" : folder;
}

/** The names in a folder, lower-case, ignored entries included: a new file must not replace those either. */
function namesIn(tree: Tree, folder: string): ReadonlySet<string> {
  const names = indexOf(tree).names.get(folder);
  if (!names) throw new OdfError(`\`${folder}\` is not a folder of these docs`);
  return names;
}

/** The first of `stem`, `stem-2`, `stem-3` and so on that is free, in any letter case. */
function freeName(taken: ReadonlySet<string>, stem: string, extension = ""): string {
  let name = `${stem}${extension}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}-${n}${extension}`;
  return name;
}

/**
 * The path of a new page titled `title` in `folder` (`""` is the root). Its text is `setFrontmatter("", { title })`.
 * `tree` is the object `readFolder` returned; read the folder again after each file you add.
 */
export function newPagePath(tree: Tree, folder: string, title: string): string {
  const at = folder.normalize("NFC");
  return inFolder(at, freeName(new Set([...namesIn(tree, at), "index.md", "readme.md"]), slugify(title), ".md"));
}

/**
 * The path of a new folder titled `title` in the folder `parent` (`""` is the root). The folder must get an `index.md`
 * with the text `folderPage({ title })`. `tree` is as for `newPagePath`.
 */
export function newFolderPath(tree: Tree, parent: string, title: string): string {
  const at = parent.normalize("NFC");
  return inFolder(at, freeName(new Set([...namesIn(tree, at), "index", "readme"]), slugify(title)));
}

/** The path of a new asset for the page at `pagePath`, from the file's own name. `tree` is as for `newPagePath`. */
export function assetPath(tree: Tree, pagePath: string, fileName: string): string {
  const folder = folderOf(pagePath);
  const assets = inFolder(folder, "assets");
  // Where letter case doesn't count, a folder `Assets` is the same folder.
  const listed = [...indexOf(tree).names].filter(([path]) => path.toLowerCase() === assets.toLowerCase());
  if (namesIn(tree, folder).has("assets") && !listed.length) {
    throw new OdfError(`\`${assets}\` is ignored or not a folder, so no asset can go into it`);
  }

  const own = fileName.normalize("NFC").split(/[/\\]/).at(-1)!;
  const name = own.replace(/\0/g, "").replace(/^\.+/, "") || "item";
  const { name: stem, ext } = posix.parse(name);
  return inFolder(assets, freeName(new Set(listed.flatMap(([, names]) => [...names])), stem, ext));
}

/** The link to write in the page at `fromPage` for the file at `toPath`: relative and percent-encoded (rule 7.6). */
export const relativeLink = (fromPage: string, toPath: string): string =>
  posix
    .relative(folderOf(fromPage), toPath)
    .split("/")
    // Parentheses would end a Markdown link.
    .map((part) => encodeURIComponent(part).replace(/\(/g, "%28").replace(/\)/g, "%29"))
    .join("/");
