// The CLI tests' collection (US-H1.7): melaio.notebook v1 files as Melaio writes them (requests with test cells, two
// flows, an env whose secret value is empty on disk), in a temp folder or imported into a test hub.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CliIO } from "../src/cli";

type Kind = "request" | "flow" | "env";
export const notebook = (kind: Kind, name: string, data: unknown, tests: string[] = []): string => JSON.stringify({
  format: "melaio.notebook", version: 1, kind, name,
  cells: [{ kind: "beepost", variant: kind, data }, ...tests.map((text) => ({ kind: "test", text }))],
}, null, 2) + "\n";

/** The API key: the env's secret, empty in its file. */
export const SECRET = "sk-cli-7c41d9e2";

const test = (name: string, check: string) => `bee.test(${JSON.stringify(name)}, () => ${check});`;

/** The request notebooks, by file. The mock answers each one by echoing the request back as JSON. */
export const REQUESTS: Record<string, string> = {
  "echo.json": notebook("request", "Echo", {
    method: "POST", url: "{{baseUrl}}/echo?key={{apiKey}}",
    headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }],
    body: { mode: "json", text: '{"user": "{{user}}"}', form: [] },
  }, [test("status is 200", "bee.expect(bee.response.status).toBe(200)")]),
  "who.json": notebook("request", "Who", { method: "GET", url: "{{baseUrl}}/who/{{user}}" },
    [test("who answers", "bee.expect(bee.response.status).toBe(200)")]),
  "fail.json": notebook("request", "Fail", { method: "GET", url: "{{baseUrl}}/fail" },
    [test("status is 201", "bee.expect(bee.response.status).toBe(201)")]),
  // its failing test's message shows the key the server got
  "leak.json": notebook("request", "Leak", { method: "GET", url: "{{baseUrl}}/leak", headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }] },
    [test("the key is nope", 'bee.expect(bee.response.json().headers["x-api-key"]).toBe("nope")')]),
  // nothing listens on port 1: the request errors
  "down.json": notebook("request", "Down", { method: "GET", url: "http://127.0.0.1:1/down" }),
};

const step = (id: string, name: string, ref: string, x: number, y = 0) => ({ id, type: "request", name, ref, x, y });
/** echo → who */
export const ECHO_FLOW = notebook("flow", "Echo flow", {
  nodes: [step("n1", "echo", "repo:echo.json", 0), step("n2", "who", "repo:who.json", 200)],
  edges: [{ from: "n1", to: "n2" }],
});
/** echo → fail → after (skipped: nothing before it succeeded); down on its own (the request errors) */
export const MIXED_FLOW = notebook("flow", "Mixed flow", {
  nodes: [
    step("n1", "echo", "repo:echo.json", 0),
    step("n2", "fail", "repo:fail.json", 200),
    { id: "n3", type: "script", name: "after", script: "return 1;", x: 400, y: 0 },
    step("n4", "down", "repo:down.json", 0, 200),
  ],
  edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }],
});

/** The env: baseUrl, user ann, the secret apiKey; profile bob (id p-bob) sets user bob. */
export const envData = (origin: string, apiKey = "") => ({
  vars: [{ key: "baseUrl", value: origin }, { key: "user", value: "ann" }, { key: "apiKey", value: apiKey, secret: true }],
  profiles: [{ id: "p-bob", name: "bob", vars: [{ key: "user", value: "bob" }] }],
});

/** A temp folder holding the collection, its env file (secret empty) and a JSON file that isn't a notebook. */
export async function collectionFolder(origin: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "beepost-cli-"));
  const files: Record<string, string> = {
    ...REQUESTS,
    "echo-flow.json": ECHO_FLOW,
    "mixed-flow.json": MIXED_FLOW,
    "flows/nested.json": ECHO_FLOW,
    "env.json": notebook("env", "Mock", envData(origin)),
    "notes.json": '{"not": "a notebook"}\n',
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  return dir;
}

/** A CliIO that keeps what the CLI prints. */
export function capture(env: Record<string, string>, cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIO = { env, cwd, out: (line) => out.push(line), err: (line) => err.push(line) };
  return { io, out, err, text: () => [...out, ...err].join("\n") };
}
