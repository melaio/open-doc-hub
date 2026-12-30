# Report — US-H3.7 Secret key rotation

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/config.ts` and `apps/server/src/main.ts`: `HUB_SECRET_KEY_PREVIOUS` is read and passed to the app as `secretKeyPrevious`.
- `apps/server/src/secrets/cipher.ts`: `previousCipherOf` checks the previous key as `HUB_SECRET_KEY` is checked; its errors name `HUB_SECRET_KEY_PREVIOUS`.
- `apps/server/src/secrets/service.ts`: `rotate` opens every secret held under the previous key, seals it with the new one and swaps the stored key check, all in one database transaction. An error names the step that failed.
- `apps/server/src/app.ts`: the rotation runs at start-up before the key check of US-H1.4/AC6, and the number of re-sealed secrets is logged. An error stops the start-up. If the previous key is still set after a rotation, the hub starts and logs a warning.
- `README.md` ("Rotating HUB_SECRET_KEY"), `.env.example` and `docker-compose.yml`: the procedure and the variable.

Later stories extended `rotate` to git source credentials (US-H7.5), spec repositories (US-H11.2) and members' forge tokens (US-H11.7).

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- Lint: the project has no lint script.

The story's test file, which starts a real hub on a temporary data folder, was also run once, apart from the gate:

- `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts --reporter=verbose`: exit 0, 6 passed (4 for this story, 1 for US-H11.2, 1 for US-H11.7)

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` — US-H3.7/AC1, US-H3.7/AC2, US-H3.7/AC3, US-H3.7/AC4
- `grep -n "HUB_SECRET_KEY_PREVIOUS" README.md .env.example` — US-H3.7/AC4 (the documented procedure)

## Not covered

- AC3: the test makes a stored value that doesn't open. A failure of the database write itself has no test; it was checked only by reading `rotate` and `Database.batch`.
- The README procedure names env secrets and workspace variables only, not the git credentials and forge tokens that later stories added to the rotation.

## Verify results

verify: pass · commit 2782c748 · diff 0c800bb3 · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V13](#v13) `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` pass · exit 0 · 5.7s
- **AC2** ticked by Verify — [V13](#v13) `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` pass · exit 0 · 5.7s
- **AC3** ticked by Verify — [V13](#v13) `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` pass · exit 0 · 5.7s
- **AC4** ticked by Verify — [V13](#v13) `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` pass · exit 0 · 5.7s; [V14](#v14) `grep -n "HUB_SECRET_KEY_PREVIOUS" README.md .env.example` pass · exit 0 · 14ms

### V13

`pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` — pass · exit 0 · 5.7s · proves US-H3.7/AC1, US-H3.7/AC2, US-H3.7/AC3, US-H3.7/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/key-rotation.test.ts (6 tests) 3361ms
   ✓ US-H11.2/AC7 spec repositories in a key rotation > re-seals the token, the deploy key and the webhook secret: each still works with the new key alone  1803ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  22:44:21
   Duration  5.14s (transform 512ms, setup 0ms, collect 1.55s, tests 3.36s, environment 0ms, prepare 58ms)
```

### V14

`grep -n "HUB_SECRET_KEY_PREVIOUS" README.md .env.example` — pass · exit 0 · 14ms · proves US-H3.7/AC4

```text
README.md
  157:Every setting is an env var. The compose file passes `HUB_SECRET_KEY`, `HUB_SECRET_KEY_PREVIOUS`, `HUB_TRASH_DAYS`, the admin, `HUB_PUBLIC_URL`, `HUB_RUN_ALLOW`, `HUB_RUN_DENY_PUBLIC`, `HUB_GITHUB_URL`, `HUB_GITLAB_URL` and their `…_CLIENT_ID` and `…_CLIENT_SECRET` from `.env`; add others under `hub.environment`.
  162:| `HUB_SECRET_KEY_PREVIOUS` | — | the key being rotated out: at start-up every secret is re-sealed with `HUB_SECRET_KEY` in one transaction (see below) |
  195:2. In `.env`, move the current key to `HUB_SECRET_KEY_PREVIOUS` and put the new one in `HUB_SECRET_KEY`.
  197:4. Remove `HUB_SECRET_KEY_PREVIOUS` (left set, it only logs a warning). From now on the old key alone is refused at start-up.
.env.example:7:# HUB_SECRET_KEY_PREVIOUS=
[outdiet] lines with errors the filter left out:
README.md:195:2. In `.env`, move the current key to `HUB_SECRET_KEY_PREVIOUS` and put the new one in `HUB_SECRET_KEY`.
README.md:197:4. Remove `HUB_SECRET_KEY_PREVIOUS` (left set, it only logs a warning). From now on the old key alone is refused at start-up.
```
