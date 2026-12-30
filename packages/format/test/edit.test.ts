// US-H1.1/AC3, AC4, AC5 — text-preserving edits give Melaio's bytes (test/golden/, written from Melaio by pnpm golden),
// change only the edited part, and fall back to JSON.stringify(nb, null, 2) + "\n" as Melaio does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { editBeepostData, editDoc, editName, readNotebook, writeCase, writeCaseInNotebook, type NotebookFile } from "../src/index";
import { CASE_201, GOLDEN, NEW_NAME, dataEdit, docAt, docEdit, fixture, fixtures, outputs } from "./cases";
import { hub } from "./hub";

const ours = outputs(hub);
const goldenText = (name: string) => readFileSync(join(GOLDEN, name), "utf8");

/** Our output for each fixture equals Melaio's, byte for byte, and so does the whole golden file. */
function sameAsMelaio(name: string) {
  const want = JSON.parse(goldenText(name)) as Record<string, string>;
  const got = JSON.parse(ours[name]) as Record<string, string>;
  expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
  for (const file of Object.keys(want)) expect(got[file], file).toBe(want[file]);
  expect(ours[name]).toBe(goldenText(name));
}

/** Where the file's first `"data": {…}` object is: [its `{`, after its `}`). */
function dataSpan(text: string): [number, number] {
  const open = text.indexOf("{", text.search(/"data"\s*:/));
  let depth = 0, inStr = false, esc = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return [open, i + 1];
  }
  throw new Error("no data object");
}

const fallback = (nb: NotebookFile) => JSON.stringify(nb, null, 2) + "\n";
/** Fixtures whose first data object isn't the cell's: the edit falls back (AC5). */
const DATA_FALLBACK = new Set(["meta-data.json"]);

describe("AC3 editBeepostData changes only the beepost cell's data", () => {
  it("equals Melaio's editBeepostDataInNotebookText on every fixture", () => sameAsMelaio("editData.json"));

  for (const { file, text } of fixtures().filter((f) => !DATA_FALLBACK.has(f.file))) {
    it(`${file}: the bytes before and after the data object are the input's`, () => {
      const out = editBeepostData(text, dataEdit);
      expect(out).not.toBe(text);
      const [open, end] = dataSpan(text);
      expect(out.slice(0, open)).toBe(text.slice(0, open));
      expect(out.slice(out.length - (text.length - end))).toBe(text.slice(end));
      const before = readNotebook(JSON.parse(text)), after = readNotebook(JSON.parse(out));
      const at = before.cells.findIndex((c) => c.kind === "beepost");
      expect(after.cells[at].data).toEqual(dataEdit(before.cells[at].data as Record<string, unknown>));
      const rest = (nb: NotebookFile) => ({ ...nb, cells: nb.cells.filter((_, i) => i !== at) });
      expect(rest(after)).toEqual(rest(before));
    });
  }

  it("leaves the text as it is when the edit changes nothing", () => {
    for (const { text } of fixtures()) expect(editBeepostData(text, (d) => d)).toBe(text);
  });
});

describe("AC4 editDoc, editName and writeCase give Melaio's bytes", () => {
  it("editDoc = editDocInNotebookText", () => sameAsMelaio("editDoc.json"));
  it("editName = editNotebookName", () => sameAsMelaio("editName.json"));
  it("writeCase = writeCaseInNotebookText, replacing a case", () => sameAsMelaio("writeCase200.json"));
  it("writeCase = writeCaseInNotebookText, adding a case", () => sameAsMelaio("writeCase201.json"));

  it("editDoc changes only that cell's string", () => {
    const text = fixture("example-get.json");
    const nb = readNotebook(JSON.parse(text));
    const md = nb.cells[0].text ?? "";
    const out = editDoc(text, 0, docEdit);
    expect(out).toBe(text.replace(JSON.stringify(md), JSON.stringify(docEdit(md))));
  });

  it("editName changes only the title's string", () => {
    const text = fixture("example.json");
    expect(editName(text, NEW_NAME)).toBe(text.replace('"name": "Echo twice"', `"name": "${NEW_NAME}"`));
  });
});

describe("AC5 the fallback writes JSON.stringify(nb, null, 2) + newline", () => {
  it("editBeepostData when the first data object isn't the cell's (meta-data.json)", () => {
    const text = fixture("meta-data.json");
    const nb = readNotebook(JSON.parse(text));
    const want = { ...nb, cells: nb.cells.map((c) => (c.kind === "beepost" ? { ...c, data: dataEdit(c.data as Record<string, unknown>) } : c)) };
    expect(editBeepostData(text, dataEdit)).toBe(fallback(want));
  });

  it("editDoc when the file escapes the cell's text unlike JSON.stringify (escaped.json)", () => {
    const text = fixture("escaped.json");
    const nb = readNotebook(JSON.parse(text));
    const at = docAt(text);
    const want = { ...nb, cells: nb.cells.map((c, i) => (i === at ? { ...c, text: docEdit(c.text ?? "") } : c)) };
    expect(editDoc(text, at, docEdit)).toBe(fallback(want));
  });

  it("editName when the first \"name\" isn't the title (late-name.json)", () => {
    const text = fixture("late-name.json");
    const nb = readNotebook(JSON.parse(text));
    expect(editName(text, NEW_NAME)).toBe(fallback({ ...nb, name: NEW_NAME }));
  });

  it("writeCase when a doc cell has to be added (bare.json)", () => {
    const text = fixture("bare.json");
    const want = writeCaseInNotebook(readNotebook(JSON.parse(text)), CASE_201);
    expect(want.cells[0]).toEqual({ kind: "markdown", text: "```response 201 Created\nContent-Type: application/json\n\n{\n  \"id\": 2\n}\n```\n" });
    expect(writeCase(text, CASE_201)).toBe(fallback(want));
  });
});
