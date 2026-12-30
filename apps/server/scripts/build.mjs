// US-H1.8/AC1: the server as one ES module for the Docker image, dist/main.mjs. The workspace packages (@beepost-hub/*,
// TypeScript sources) are bundled in; every npm package stays an import of the image's production node_modules (some are
// native addons). No source maps. The runner reads its script sandbox next to its module, so sandbox.js is copied beside.
import { copyFile, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const app = fileURLToPath(new URL("..", import.meta.url));
const dist = join(app, "dist");
const require = createRequire(import.meta.url);

/** npm packages (and node: builtins) stay imports; only the workspace's own packages are bundled. */
const npmExternal = {
  name: "npm-external",
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => (a.path.startsWith("@beepost-hub/") ? undefined : { path: a.path, external: true }));
  },
};

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await build({
  entryPoints: [join(app, "src/main.ts")],
  outfile: join(dist, "main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  legalComments: "none",
  plugins: [npmExternal],
  logLevel: "warning",
});
await copyFile(join(dirname(require.resolve("@beepost-hub/runner")), "sandbox.js"), join(dist, "sandbox.js"));
