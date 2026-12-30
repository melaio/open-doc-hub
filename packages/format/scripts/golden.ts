// Writes test/golden/*.json from Melaio's own notebook.ts (US-H1.1): what the hub's tests compare with, byte for byte.
//   pnpm golden         rewrite the golden files from Melaio
//   pnpm golden:check   only check that Melaio still gives them (exit 1 when it doesn't)
// MELAIO_ONE: the melaio-one checkout (default: next to this repository).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GOLDEN, outputs, type Impl } from "../test/cases";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const melaio = resolve(process.env.MELAIO_ONE ?? join(pkg, "../../../melaio-one"));
const src = join(melaio, "frontend/src/lib/beequest/notebook.ts");
if (!existsSync(src)) {
  console.error(`Melaio's notebook.ts is not at ${src}: set MELAIO_ONE to the melaio-one checkout`);
  process.exit(2);
}

interface MelaioCell { kind: string; data?: unknown }
const m = (await import(pathToFileURL(src).href)) as {
  readNotebook: Impl["readNotebook"];
  editBeepostDataInNotebookText: Impl["editBeepostData"];
  editDocInNotebookText: Impl["editDoc"];
  editNotebookName: Impl["editName"];
  writeCaseInNotebookText: Impl["writeCase"];
  notebookOf(it: { id: string; kind: string; name: string; data: unknown }): { cells: MelaioCell[] };
};

const melaioImpl: Impl = {
  readNotebook: m.readNotebook,
  editBeepostData: m.editBeepostDataInNotebookText,
  editDoc: m.editDocInNotebookText,
  editName: m.editNotebookName,
  writeCase: m.writeCaseInNotebookText,
  // Melaio keeps envForFile private: notebookOf writes an environment's cell with it.
  envForFile: (data) => m.notebookOf({ id: "", kind: "env", name: "env", data }).cells.find((c) => c.kind === "beepost")?.data,
};

const check = process.argv.includes("--check");
let differ = 0;
mkdirSync(GOLDEN, { recursive: true });
for (const [name, text] of Object.entries(outputs(melaioImpl))) {
  const path = join(GOLDEN, name);
  if (!check) {
    writeFileSync(path, text);
    console.log(`wrote ${name}`);
  } else if (existsSync(path) && readFileSync(path, "utf8") === text) {
    console.log(`same ${name}`);
  } else {
    differ++;
    console.error(`differs ${name}`);
  }
}
process.exit(differ ? 1 : 0);
