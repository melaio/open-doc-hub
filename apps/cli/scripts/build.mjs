// US-H1.8/AC1: beepost as one executable ES module for the Docker image, dist/beepost.mjs (on the image's PATH as
// `beepost`). The workspace packages are bundled in; npm packages stay imports of the image's production node_modules.
// No source maps. isolated-vm needs --no-node-snapshot, hence the shebang; the runner's sandbox.js is copied beside.
import { chmod, copyFile, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const app = fileURLToPath(new URL("..", import.meta.url));
const dist = join(app, "dist");
const out = join(dist, "beepost.mjs");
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
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  legalComments: "none",
  banner: { js: "#!/usr/bin/env -S node --no-node-snapshot" },
  plugins: [npmExternal],
  logLevel: "warning",
});
await chmod(out, 0o755);
await copyFile(join(dirname(require.resolve("@beepost-hub/runner")), "sandbox.js"), join(dist, "sandbox.js"));
