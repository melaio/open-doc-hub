# Report — US-H4.8 CLI stdio bridge and client setup

## What changed

- `apps/cli/src/mcp.ts` (new): `beepost mcp`, the stdio bridge to API-MCP-ENDPOINT.
- `apps/cli/src/args.ts`: `parseMcpArgs()`, and the new command in the help and in the unknown-command error.
- `apps/cli/src/main.ts`: hands `beepost mcp` to the bridge, with stdin.
- `apps/cli/package.json`: the description names the new command.
- `apps/cli/test/mcp.test.ts` (new): starts the real `bin/beepost.js` process against a test hub and a stand-in server.
- `README.md`: the "Use with AI assistants" section, and the `HUB_MCP` row US-H4.1 left for this story.

## Choices

- **No MCP SDK in the CLI.** The bridge passes each message through as text, so answers stay unchanged and no dependency is added. Tool logic stays on the server, as the spec decided.
- **A check at start-up.** A `GET /mcp` must answer 405, which the hub does once it accepts the token. A wrong URL, a refused token or `HUB_MCP=off` therefore fails at once instead of at the first message.
- **A hub lost mid-session ends the bridge** with code 2, as AC2 says. Any other HTTP error (a body over the limit, a proxy's 502) becomes a JSON-RPC error for that request, and the bridge goes on.
- **Unknown arguments are not repeated** in the error: one may be a token.
- **`beepost mcp --help` writes to stderr**, because stdout is for MCP messages only.

## Outside touches

None.

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost/cli typecheck`: passed, no errors (sources and tests).
- `pnpm --filter @beepost/cli build`: passed, `dist/beepost.mjs` written.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/cli/test/mcp.test.ts`. They typecheck; Verify runs them.

- **AC1** "US-H4.8/AC1": `initialize`, `tools/list`, a tool call and an unknown method give the same text as a direct `POST /mcp`; message bodies reach the server byte for byte.
- **AC2** "US-H4.8/AC2": a missing token, an unreachable hub, a refused token, no `/mcp`, a bad command line and a hub lost mid-session each give one stderr line and code 2, with nothing but MCP messages on stdout.
- **AC3** "US-H4.8/AC3": a token given as an argument is refused, not shown, and nothing is sent; a malformed token, or one the server repeats in an error, is not shown either.
- **AC4** "US-H4.8/AC4": the README section names each client and the token screen; its JSON configs parse, and `beepost mcp` accepts their arguments.

## Verify

- `pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` — US-H4.8/AC1, US-H4.8/AC2, US-H4.8/AC3, US-H4.8/AC4

## Left out and follow-ups

- `@beepost/cli` is not on npm (see the report of US-H1.7), so the README installs `beepost` from a checkout or uses the Docker image.
- The README's configs were not tried in Claude Code, Claude Desktop or Cursor themselves.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 12:26: a batch of 2 built stories (US-H4.7, US-H4.8), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V3](#v3) `pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` pass · exit 0 · 7.7s
- **AC2** ticked by Verify — [V3](#v3) `pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` pass · exit 0 · 7.7s
- **AC3** ticked by Verify — [V3](#v3) `pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` pass · exit 0 · 7.7s
- **AC4** ticked by Verify — [V3](#v3) `pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` pass · exit 0 · 7.7s

### V3

`pnpm --filter @beepost/cli exec vitest run test/mcp.test.ts` — pass · exit 0 · 7.7s · proves US-H4.8/AC1, US-H4.8/AC2, US-H4.8/AC3, US-H4.8/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/cli

 ✓ test/mcp.test.ts (8 tests) 4670ms
   ✓ US-H4.8/AC1 the bridge > answers over stdio exactly what the hub's /mcp answers  332ms
   ✓ US-H4.8/AC1 the bridge > forwards each message's bytes, and names the agreed protocol version after initialize  358ms
   ✓ US-H4.8/AC1 the bridge > turns an answer that isn't MCP into a JSON-RPC error for the request, and goes on  389ms
   ✓ US-H4.8/AC2 errors: one line on stderr, code 2, nothing on stdout > for a missing token, an unreachable hub, a refused token, no /mcp and a bad command line  2075ms
   ✓ US-H4.8/AC3 the token > is never taken from an argument, nor shown when given as one  666ms
   ✓ US-H4.8/AC3 the token > is not shown when it can't be sent, nor when the server repeats it  466ms

 Test Files  1 passed (1)
      Tests  8 passed (8)
   Start at  12:26:56
   Duration  6.35s (transform 293ms, setup 0ms, collect 1.48s, tests 4.67s, environment 0ms, prepare 37ms)
```
