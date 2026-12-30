---
id: US-H4.8
title: CLI stdio bridge and client setup
fr: FR-H4.1
persona: DEV
priority: S
status: done
after: [US-H4.1]
touches: [apps/cli/src/mcp.ts, apps/cli/src/args.ts, apps/cli/src/main.ts, apps/cli/package.json, apps/cli/test/mcp.test.ts, README.md]
---
# US-H4.8 — CLI stdio bridge and client setup

> [H4](spec.md) · **FR-H4.1 Connecting** — clients that only speak stdio reach the hub through the CLI.

## User story

As a developer, I want to add the hub to Claude Desktop, Claude Code or Cursor with one command line, so that I don't run a proxy myself.

## Acceptance criteria

- [x] **AC1** `beepost mcp --hub <url>` with `BEEPOST_TOKEN` speaks MCP over stdio and forwards every message to `<url>/mcp`, returning its answers unchanged.
- [x] **AC2** A missing token or an unreachable hub exits with a one-line error on stderr and code 2; nothing but MCP messages is written to stdout.
- [x] **AC3** The token is read from the environment only, never from an argument, and never printed.
- [x] **AC4** README has a "Use with AI assistants" section with the config for Claude Code (`claude mcp add`), Claude Desktop, Cursor and a direct HTTP client, and how to make a viewer or editor token on SCR-ACCOUNT-TOKENS.

## Required tests

- `apps/cli/test/mcp.test.ts`: a round trip to a test hub, missing token, stdout clean (AC1–AC3)
