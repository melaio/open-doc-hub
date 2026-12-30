// US-H1.5/AC3: writes test/golden/melaio-run.json from Melaio's own beequest/run.ts — what the hub's runner must give
// for the same notebooks, environment and mock API (request.test.ts and flow.test.ts compare). Melaio's runner is built
// for node as its CLI builds it (frontend/scripts/build-cli.mjs): "../ipc" swapped for a stub whose beeSend answers
// from test/cases.ts's mock (no network), and scripts in a worker_threads worker running its script.worker.ts.
//   pnpm golden         rewrite the golden file from Melaio
//   pnpm golden:check   only check that Melaio still gives it (exit 1 when it doesn't)
// MELAIO_ONE: the melaio-one checkout (default: next to this repository).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { STATUS_CODES } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker as NodeWorker } from "node:worker_threads";
import { build, type Plugin } from "esbuild";
import { CASES, GOLDEN_FILE, MOCK, record, respond, type Recorded } from "../test/cases";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const melaio = resolve(process.env.MELAIO_ONE ?? join(pkg, "../../../melaio-one"));
const lib = join(melaio, "frontend/src/lib/beequest");
if (!existsSync(join(lib, "run.ts"))) {
  console.error(`Melaio's run.ts is not at ${join(lib, "run.ts")}: set MELAIO_ONE to the melaio-one checkout`);
  process.exit(2);
}

// What run.ts and save.ts import as "../ipc": beeSend goes to globalThis.__beeSend (below); no cookie jar.
const IPC = `export const api = {
  beeSend: (q) => globalThis.__beeSend(q),
  beeCookies: async () => [],
  beeEditCookies: async () => [],
};
export const errMsg = (e) => (e instanceof Error ? e.message : String(e));
export const isCancelled = (e) => e instanceof Error && e.name === "CancelError";
`;
const ipc: Plugin = {
  name: "melaio-ipc",
  setup(b) {
    b.onResolve({ filter: /^\.\.\/ipc$/ }, () => ({ path: "ipc", namespace: "golden" }));
    b.onLoad({ filter: /.*/, namespace: "golden" }, () => ({ contents: IPC, loader: "js" }));
  },
};
// Melaio's cli/script-worker.mjs: `self` is the worker's global, its messages go through worker_threads.
const WORKER_SHIM = `const { parentPort } = require("node:worker_threads");
globalThis.self = globalThis;
globalThis.postMessage = (m) => parentPort.postMessage(m);
Object.defineProperty(globalThis, "onmessage", {
  configurable: true,
  set(f) { parentPort.removeAllListeners("message"); if (f) parentPort.on("message", (data) => f({ data })); },
});
`;

const out = mkdtempSync(join(tmpdir(), "melaio-run-"));
const main = join(out, "melaio-run.mjs"), worker = join(out, "script-worker.cjs");
await build({
  stdin: {
    contents: `export { runFlow, sendRequest } from ${JSON.stringify(join(lib, "run.ts"))};\nexport { flowOf } from ${JSON.stringify(join(lib, "model.ts"))};\n`,
    resolveDir: lib, loader: "ts", sourcefile: "golden-entry.ts",
  },
  bundle: true, platform: "node", format: "esm", target: "node22", outfile: main, plugins: [ipc], logLevel: "warning",
});
await build({
  entryPoints: [join(lib, "script.worker.ts")],
  bundle: true, platform: "node", format: "cjs", target: "node22", outfile: worker, banner: { js: WORKER_SHIM }, plugins: [ipc], logLevel: "warning",
});

// Melaio's cli/node.mjs nodeWorkers: a script's Worker is a worker_threads worker with an empty process.env.
(globalThis as unknown as { Worker: unknown }).Worker = class {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
  private readonly w = new NodeWorker(worker, { env: {} });
  constructor() {
    this.w.on("message", (data) => this.onmessage?.({ data }));
    this.w.on("error", (e) => this.onerror?.({ message: e?.message ?? String(e), preventDefault() {} }));
  }
  postMessage(m: unknown) { this.w.postMessage(m); }
  terminate() { void this.w.terminate(); }
};

// Melaio's core sending to the mock API, in memory.
interface SendReq { method: string; url: string; headers?: { name: string; value: string }[]; body?: string }
(globalThis as unknown as { __beeSend: (q: SendReq) => Promise<unknown> }).__beeSend = async (q) => {
  const u = new URL(q.url);
  const headers: Record<string, string> = {};
  for (const h of q.headers ?? []) headers[h.name.toLowerCase()] = h.value;
  const r = respond({ method: q.method.toUpperCase(), url: u.pathname + u.search, headers, body: q.body ?? "" });
  return {
    status: r.status, statusText: STATUS_CODES[r.status] ?? "", url: q.url,
    headers: Object.entries(r.headers).map(([name, value]) => ({ name, value })),
    body: r.body, size: Buffer.byteLength(r.body), timeMs: 1,
  };
};

type Step = Parameters<typeof record>[0];
const m = (await import(pathToFileURL(main).href)) as {
  sendRequest(it: unknown, items: unknown[], sc: unknown): Promise<Step>;
  runFlow(f: unknown, items: unknown[], sc: unknown, opts: { onStep(s: unknown): void }): Promise<Step[]>;
  flowOf(it: unknown): unknown;
};

const results: Record<string, Recorded[]> = {};
for (const c of CASES(MOCK)) {
  const sc = { vars: {}, env: { ...c.env }, steps: {}, secrets: [...c.secrets] };
  const steps = c.target.kind === "flow" ? await m.runFlow(m.flowOf(c.target), c.items, sc, { onStep() {} }) : [await m.sendRequest(c.target, c.items, sc)];
  results[c.name] = steps.map((s) => record(s, MOCK));
  console.log(`ran ${c.name}`);
}
rmSync(out, { recursive: true, force: true });

const text = JSON.stringify(results, null, 2) + "\n";
if (process.argv.includes("--check")) {
  const same = existsSync(GOLDEN_FILE) && readFileSync(GOLDEN_FILE, "utf8") === text;
  console.log(same ? `same ${GOLDEN_FILE}` : `differs ${GOLDEN_FILE}`);
  process.exit(same ? 0 : 1);
}
mkdirSync(dirname(GOLDEN_FILE), { recursive: true });
writeFileSync(GOLDEN_FILE, text);
console.log(`wrote ${GOLDEN_FILE}`);
process.exit(0);
