// beepost's process (US-H1.7): the arguments, environment, working folder and terminal handed to cli(), or to mcp() for
// `beepost mcp` (US-H4.8); its answer is the exit code (AC3).
import { cli, type CliIO } from "./cli";
import { links } from "./links";
import { mcp } from "./mcp";

const [command, ...rest] = process.argv.slice(2);
const io: CliIO = {
  env: process.env,
  cwd: process.cwd(),
  out: (line) => process.stdout.write(line + "\n"),
  err: (line) => process.stderr.write(line + "\n"),
};
// US-H9.2: `beepost links`, the broken-link check for CI.
const code = command === "mcp"
  ? await mcp(rest, { ...io, in: process.stdin })
  : command === "links"
    ? await links(rest, io)
    : await cli(process.argv.slice(2), io);
process.exitCode = code;
// A keep-alive socket left open mustn't keep the CI job waiting.
setTimeout(() => process.exit(code), 1000).unref();
