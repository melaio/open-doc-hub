// `@beepost-hub/odf/frontmatter`: what a browser can use of the package (US-H7.2). Nothing here may import a `node:`
// module, directly or through another file.
export { OdfError } from "./errors";
export { parseFrontmatter, type Frontmatter, type StandardKeys } from "./frontmatter";
export { slugify } from "./slug";
export { folderPage, setFrontmatter, type FrontmatterPatch } from "./write";
