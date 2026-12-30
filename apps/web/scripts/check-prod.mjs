// US-H1.6/AC9: a production build carries no screen badge and no data-screen-id (AGENTS.md: dev builds show them,
// release builds don't). Run after `vite build`; exits 1 and names the files that still hold one.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const BANNED = ["data-screen-id", "screen-badge"];
const KINDS = [".js", ".mjs", ".css", ".html"];

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else if (KINDS.some((k) => e.name.endsWith(k))) out.push(p);
  }
  return out;
}

const all = await files(dist).catch(() => []);
if (!all.length) {
  console.error(`check-prod: FAIL, no build in ${dist}; run vite build first`);
  process.exit(1);
}
const found = [];
for (const f of all) {
  const text = await readFile(f, "utf8");
  for (const b of BANNED) if (text.includes(b)) found.push(`${f}: ${b}`);
}
if (found.length) {
  console.error(`check-prod: FAIL\n${found.join("\n")}`);
  process.exit(1);
}
console.log(`check-prod: ok, ${all.length} files, none holds ${BANNED.join(" or ")}`);
