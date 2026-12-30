# Report — US-H1.4 Encrypted environment secrets

## What changed

- `apps/server/src/secrets/`:
  - `cipher.ts`: AES-256-GCM with a random 96-bit nonce per value, stored as base64(nonce | ciphertext | tag). The key id is the first 64 bits of a SHA-256 over the key. `HUB_SECRET_KEY` must be 32 bytes, written as hex or base64. The additional authenticated data (AAD) ties each value to its notebook, profile and variable.
  - `env.ts`: which variables are secret (same rule as Melaio's `envForFile`); `cleanEnv` rewrites only the beepost cell's data as `envForFile` writes it and returns the values it took out; `markSecret`.
  - `service.ts`: `SecretService`: the key check value (AC6), `put`, `refs`, `reveal`. A value that doesn't decrypt is an error, never garbage.
- `apps/server/src/routes/secrets.ts`: `API-SECRET-LIST` (GET `…/collections/:col/secrets/<file>`, viewer), `API-SECRET-SET` (PUT `…/secrets/<file>` with `{ name, profile?, value }`, editor), `API-SECRET-REVEAL` (POST `…/reveal/<file>` with `{ name, profile? }`, editor, logs `secret revealed` with the user and variable).
- `apps/server/test/secrets.test.ts` (AC1, AC2, AC3, AC6), `apps/server/test/secrets-roles.test.ts` (AC4, AC5).

## Outside touches

- `apps/server/src/db/schema.ts`: two new tables. `secret_keys` holds the key id and check value. `env_secrets` holds notebook_id (→ notebooks, ON DELETE CASCADE), profile, name, key_id, value (sealed), updated_by and updated_at. Both are additive (`CREATE TABLE IF NOT EXISTS`), with the same SQL on SQLite and Postgres. Needed by AC1, AC6 and the spec decision "encrypted in the database". **Schema change: to review.**
- `apps/server/src/storage/store.ts`: import and save move an env's secret values into the store (AC3). GET and export empty them for every role, even in a file dropped into the folder (AC4, AC5). Adds `setSecret`, `listSecrets` and `revealSecret`; `putRow` now returns the row id. The import and save responses gain `secretsMoved` for an env (AC3).
- `apps/server/src/auth/roles.ts`: the rules for the three `API-SECRET-*` routes. Without them the access check refuses to register the routes.
- `apps/server/src/app.ts`: the `secretKey` option. It reads the key first, checks it against the stored check value (AC6), and registers the routes.
- `apps/server/src/config.ts`, `apps/server/src/main.ts`: read `HUB_SECRET_KEY`. `configFromEnv` doesn't throw, because `auth.test.ts` calls it without a key; `buildApp` is what refuses to start.
- `apps/server/test/hub.ts`: the test key `SECRET_KEY`; empties the new tables on Postgres.
- `apps/server/test/roles.test.ts`: three rows in the US-H1.3/AC5 matrix. Its first test requires every `ACCESS` id to be tested.
- `apps/server/test/import-export.test.ts`: the US-H1.2/AC2 and AC4 tests expected every fixture back byte for byte. `env/staging.json` has secret values, which AC3 now moves out, so for that file they expect what `envForFile` writes. **Changes what a US-H1.2 test asserts: to review.**

## Notes

- API-NOTEBOOK-SAVE also moves secret values out. No AC asks for this, but the decision of 2026-11-30 says the file keeps them empty.
- A file dropped into the data folder (start-up scan) keeps its values on disk until it is saved; no read returns them. Follow-up: the scan could move them too.
- Write order: file, then notebook row, then secrets. If the database fails after the file is written, the moved values are lost and the request answers 500.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `secrets.test.ts` › "API-SECRET-SET seals the value with AES-256-GCM…": 200 with `X-Api-Id: API-SECRET-SET` and no value in the answer; rows for `/k` and `echo/k` (a profile). Each `value` column contains no plain text, not even base64-decoded. It is 12 + len + 16 bytes and decrypts independently with `node:crypto` `aes-256-gcm` under `HUB_SECRET_KEY` (key id checked). Two rows with the same value have different nonces. The SQLite files hold no plain value. Setting it again replaces the value. › "answers 400… 404… 422": bad input changes neither a row nor the file. |
| AC2 | `secrets.test.ts` › "after API-SECRET-SET the file has an empty value and secret: true…": the file equals `editBeepostData(original, envForFile(+{key, "", secret:true}))`, and export returns it as is. › "marking a variable secret empties it everywhere…": every `baseUrl` is `{value: "", secret: true}`, and the 3 values taken out are still revealed. › "exports an imported env exactly as Melaio's envForFile writes it": the data equals Melaio's golden `envForFile.json["env/staging.json"]`. |
| AC3 | `secrets.test.ts` › "moves them into the secret store…": 201 with `secretsMoved: 4`. The file equals what `envForFile` writes and holds none of the 4 values; the version is its sha256; the 4 rows are revealed back. › "…multipart import and… a save": `secretsMoved: 4` both ways. › "writes an env without secret values byte for byte": `secretsMoved: 0`, bytes unchanged. |
| AC4 | `secrets-roles.test.ts` › "gets staging.json / dropped.json from API-NOTEBOOK-GET and API-NOTEBOOK-EXPORT with every secret value empty": 200; the 4 secret variables are `{value: "", secret: true}` and no value is in the body, even for a file put on disk by hand. › "…API-SECRET-LIST": exactly `{name, profile?, set}` for the 4 variables (`admin/password` has `set: false`). › "can't reveal a value": 403. The roles matrix (`roles.test.ts`, 133 tests) covers the 3 routes for every role, by session and by token. |
| AC5 | `secrets-roles.test.ts` › "editor / owner: no read returns a value; API-SECRET-REVEAL does, and logs…": GET, export and list carry no value. Reveal answers `{name, profile, value: "hunter2"}`, and exactly one `secret revealed` log line has `{user: "<role>@hub.test", workspace, collection, notebook, profile, variable: "password"}`; no log line holds any value. › "answers 404 for a secret with no value". |
| AC6 | `secrets.test.ts` › "a restart with another key fails with a clear error…": `buildApp` rejects with `HUB_SECRET_KEY is not the key this hub's secrets were stored with (stored key id …, given key id …)`. Restarting with the right key reveals `sk-staging-123`. › "refuses to start without HUB_SECRET_KEY or with one that isn't 32 bytes". › "a stored value that doesn't open with the key gives an error, never garbage": 500 `can't be decrypted`. |

### Commands and results

On SQLite, from `apps/server`:

| Required test | ACs | Result |
|---|---|---|
| `test/secrets.test.ts` | AC1, AC2, AC3, AC6 | 11 passed, 0 failed |
| `test/secrets-roles.test.ts` | AC4, AC5 | 7 passed, 0 failed |

- `pnpm --filter @beepost-hub/server typecheck`: `tsc --noEmit` finished with no errors.
- `npx vitest run test/secrets.test.ts test/secrets-roles.test.ts test/roles.test.ts test/import-export.test.ts test/auth.test.ts test/storage.test.ts test/save-conflict.test.ts test/tokens.test.ts`:

  ```
  Test Files  8 passed (8)
       Tests  219 passed (219)
  ```

  The touched files from earlier stories still pass: import-export 38, roles 133, auth 10, storage 11, tokens 4, save-conflict 5.
- Postgres (`HUB_DATABASE_URL`): not run locally (no Postgres on this machine). The CI matrix from US-H1.2 runs the same files there; the new tables use the same SQL on both.
