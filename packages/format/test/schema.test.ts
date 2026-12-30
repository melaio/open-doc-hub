// US-H1.1/AC1, AC2, AC7 — notebookSchema reads every fixture as Melaio's readNotebook does and rejects with its
// messages; items are `repo:<file>` and a flow's references resolve with them. test/golden/ comes from Melaio (pnpm golden).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileOfItem, itemIdOf, itemIdUnder, notebookItem, notebookSchema, readNotebook, resolveFlowRefs } from "../src/index";
import { FIXTURES, GOLDEN, fixtures, invalid, messageOf } from "./cases";

const golden = (name: string) => JSON.parse(readFileSync(join(GOLDEN, name), "utf8")) as Record<string, unknown>;
const viaSchema = (value: unknown) => {
  const r = notebookSchema.safeParse(value);
  if (!r.success) throw new Error(r.error.issues[0]?.message);
  return r.data;
};

describe("AC1 notebookSchema accepts every fixture and returns readNotebook's object", () => {
  const read = golden("read.json");
  it("has a golden object for every fixture", () => {
    expect(Object.keys(read).sort()).toEqual(fixtures().map((f) => f.file).sort());
  });
  for (const { file, text } of fixtures()) {
    it(file, () => {
      const r = notebookSchema.safeParse(JSON.parse(text));
      expect(r.success).toBe(true);
      // the same keys in the same order, not just equal values
      expect(JSON.stringify(r.data)).toBe(JSON.stringify(read[file]));
      expect(readNotebook(JSON.parse(text))).toEqual(read[file]);
    });
  }
});

describe("AC2 notebookSchema rejects with readNotebook's message", () => {
  const errors = golden("errors.json");
  const named = ["wrong format", "wrong version", "unknown kind", "empty name", "missing cells", "more than 200 cells",
    "unknown cell kind", "no beepost cell", "two beepost cells", "variant differs from kind"];
  it("Melaio rejects every case the criterion names, and accepts 200 cells", () => {
    for (const name of named) expect(errors[name], name).not.toBe("accepted");
    expect(errors["exactly 200 cells"]).toBe("accepted");
  });
  for (const [name, value] of Object.entries(invalid())) {
    it(name, () => {
      expect(messageOf(() => viaSchema(value))).toBe(errors[name]);
      expect(messageOf(() => readNotebook(value))).toBe(errors[name]);
    });
  }
});

describe("AC7 item ids are repo:<file> and a flow's references resolve with them", () => {
  const items = fixtures().map(({ path, text }) => notebookItem(readNotebook(JSON.parse(text)), itemIdUnder(FIXTURES, path)));

  it("names each notebook by its path under the collection root, with / separators", () => {
    const ids = items.map((it) => it.id);
    expect(ids).toContain("repo:example-get.json");
    expect(ids).toContain("repo:env/example.json");
    expect(itemIdOf("env\\example.json")).toBe("repo:env/example.json");
    expect(itemIdOf("./env/example.json")).toBe("repo:env/example.json");
    expect(itemIdUnder("C:\\hub\\ws\\api", "C:\\hub\\ws\\api\\env\\example.json")).toBe("repo:env/example.json");
    expect(fileOfItem("repo:env/example.json")).toBe("env/example.json");
    expect(fileOfItem("lib-123")).toBeUndefined();
  });

  it("refuses a path outside the collection", () => {
    expect(() => itemIdOf("../secrets.json")).toThrow();
    expect(() => itemIdUnder("/data/ws/api", "/data/ws/other/a.json")).toThrow();
  });

  it("resolves the flow's request steps to the request notebooks", () => {
    const flow = items.find((it) => it.id === "repo:example.json");
    expect(flow?.kind).toBe("flow");
    const { resolved, missing } = resolveFlowRefs(flow?.data, items);
    expect(missing).toEqual([]);
    expect(resolved.map((r) => [r.node, r.item.id, r.item.name])).toEqual([
      ["n1", "repo:example-get.json", "Echo a GET"],
      ["n2", "repo:example-post.json", "Echo a POST"],
    ]);
  });

  it("reports a reference no notebook has", () => {
    const flow = { nodes: [{ id: "n1", type: "request", ref: "repo:gone.json" }, { id: "n2", type: "flow", flowRef: "repo:example.json" }] };
    const { resolved, missing } = resolveFlowRefs(flow, items);
    expect(missing).toEqual([{ node: "n1", ref: "repo:gone.json" }]);
    expect(resolved.map((r) => r.item.id)).toEqual(["repo:example.json"]);
  });
});
