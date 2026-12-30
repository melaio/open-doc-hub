// US-H1.1/AC6 — envForFile empties every secret value, keeps `secret: true` and every other field, as Melaio's does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envForFile, readNotebook } from "../src/index";
import { GOLDEN, fixture } from "./cases";

const envData = (file: string) => readNotebook(JSON.parse(fixture(file))).cells.find((c) => c.kind === "beepost")?.data;

describe("AC6 envForFile", () => {
  it("empties secrets in vars and in each profile's vars, keeping secret: true and every other field", () => {
    const data = envData("env/staging.json");
    const before = structuredClone(data);
    expect(envForFile(data)).toEqual({
      vars: [
        { key: "baseUrl", value: "https://staging.example.com" },
        { key: "apiKey", value: "", secret: true },
        { key: "region", value: "eu", off: true },
      ],
      vault: "staging",
      production: false,
      profiles: [
        { id: "admin", name: "Admin", login: "login-admin", vars: [{ key: "username", value: "admin" }, { key: "password", value: "", secret: true }] },
        // Melaio's rule: a key secret anywhere is secret everywhere
        { id: "user", name: "User", vars: [{ key: "username", value: "user" }, { key: "password", value: "", secret: true }, { key: "apiKey", value: "", secret: true }] },
      ],
    });
    expect(data).toEqual(before); // the input is not changed
  });

  it("keeps an environment with no secret as it is", () => {
    const data = envData("env/example.json");
    expect(envForFile(data)).toEqual(data);
  });

  it("gives Melaio's output byte for byte on every env fixture", () => {
    const want = JSON.parse(readFileSync(join(GOLDEN, "envForFile.json"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(want).sort()).toEqual(["env/example.json", "env/staging.json"]);
    for (const file of Object.keys(want)) expect(JSON.stringify(envForFile(envData(file)), null, 2), file).toBe(JSON.stringify(want[file], null, 2));
  });
});
