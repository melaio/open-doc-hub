// US-H8.4/AC4: a folder of 2 000 pages reads in under 1 s. ci.yml runs this on the CI runner.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFolder } from "../src/index";

const FOLDERS = 20;
const PAGES = 100;
const LIMIT_MS = 1000;

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "odf-perf-"));
  const text = "Some text with a [link](page-1.md) and `code` in it, as a page of docs has.\n".repeat(20);
  for (let f = 1; f <= FOLDERS; f++) {
    mkdirSync(join(dir, `folder-${f}`));
    for (let p = 1; p <= PAGES; p++) {
      const head = `---\ntitle: Page ${p} of ${f}\ndescription: A page\ntags: [one, two]\n---\n`;
      writeFileSync(join(dir, `folder-${f}/page-${p}.md`), `${head}# Heading\n\n${text}\n## More\n\n${text}`);
    }
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("US-H8.4/AC4 reads 2 000 pages in under 1 s", async () => {
  // The best of three: other work on the machine slows a run down, the reader itself doesn't vary.
  let ms = Infinity;
  let tree = await readFolder(dir);
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    tree = await readFolder(dir);
    ms = Math.min(ms, performance.now() - start);
  }
  console.log(`readFolder: ${FOLDERS * PAGES} pages in ${Math.round(ms)} ms`);
  expect(tree.children.flatMap((n) => n.children ?? [])).toHaveLength(2000);
  expect(ms).toBeLessThan(LIMIT_MS);
});
