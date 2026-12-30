// US-H8.1: the text of standard/odf/v1.md stays in step with its conformance cases (US-H8.3).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const odf = fileURLToPath(new URL("../../../standard/odf/", import.meta.url));
const text = readFileSync(`${odf}v1.md`, "utf8");
const conformance = `${odf}conformance`;

const CASE = /\[(\d{2}-[a-z0-9-]+)\](?!:)/g;
const sorted = (names: Iterable<string>): string[] => [...new Set(names)].sort();
const casesIn = (s: string): string[] => [...s.matchAll(CASE)].map((m) => m[1]!);

/** The numbered rules (`**1.2** …`), one paragraph each. */
const rules = text.split("\n").filter((line) => /^\*\*\d+\.\d+\*\*/.test(line));
const cited = sorted(casesIn(text));
const defined = [...text.matchAll(/^\[(\d{2}-[a-z0-9-]+)\]: (\S+)$/gm)].map((m) => ({ name: m[1]!, target: m[2]! }));

describe("US-H8.1 standard/odf/v1.md", () => {
  it("every rule names at least one conformance case", () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.filter((rule) => !casesIn(rule).length)).toEqual([]);
  });

  it("every case it names links to that case's folder, and no link is unused", () => {
    expect(sorted(defined.map((d) => d.name))).toEqual(cited);
    for (const { name, target } of defined) expect(target).toBe(`conformance/${name}/`);
  });

  // The folders come with US-H8.3: this check turns itself on as soon as standard/odf/conformance/ is there.
  it.skipIf(!existsSync(conformance))("every case it names exists, and every case is named", () => {
    const folders = readdirSync(conformance, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    expect(sorted(folders)).toEqual(cited);
  });

  it("is under 2,500 words", () => {
    expect(text.split(/\s+/).filter(Boolean).length).toBeLessThan(2500);
  });

  it("AC6: names Melaio, Beepost or the hub only in an example or an existing format name", () => {
    const naming = text.split("\n").filter((line) => /melaio|beepost|\bhub\b/i.test(line));
    expect(naming.filter((line) => !/for example|"melaio\.notebook"/.test(line))).toEqual([]);
  });
});
