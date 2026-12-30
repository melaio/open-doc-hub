---
id: US-H1.4
title: Encrypted environment secrets
fr: FR-H1.2
persona: USER
priority: M
status: done
after: [US-H1.3]
touches: [apps/server/src/secrets, apps/server/src/routes/secrets.ts, apps/server/src/storage/store.ts, apps/server/src/db/schema.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/test/hub.ts, apps/server/test/roles.test.ts, apps/server/test/import-export.test.ts, apps/server/test/secrets.test.ts, apps/server/test/secrets-roles.test.ts]
---
# US-H1.4 — Encrypted environment secrets

> [H1](spec.md) · **FR-H1.2 Access** — secret values are encrypted at rest, kept out of the notebook files, and never returned to viewers.

## User story

As a workspace editor, I want to store tokens and passwords for an environment on the hub, so that my team and CI can run notebooks without anyone pasting secrets into files or seeing them when they don't need to.

## Acceptance criteria

- [x] **AC1** Setting a secret (API-SECRET-SET) for env notebook `e`, variable `k` (and optional profile) stores it encrypted with AES-256-GCM under `HUB_SECRET_KEY`; the database column never holds the plain value.
- [x] **AC2** The env notebook file on disk keeps `value: ""` and `secret: true` for that variable, so exporting it gives exactly what Melaio's `envForFile` writes.
- [x] **AC3** Importing an env notebook that has non-empty secret values moves them into the secret store and writes the file with them emptied; the import response says how many were moved.
- [x] **AC4** For a viewer, API-NOTEBOOK-GET and API-NOTEBOOK-EXPORT return secret values empty, and API-SECRET-LIST returns only the names and whether each is set.
- [x] **AC5** For editors and owners, a secret value is returned only by API-SECRET-REVEAL, and each reveal is written to the server log with the user and the variable name, not the value.
- [x] **AC6** Starting the server with a different `HUB_SECRET_KEY` than the one secrets were stored with fails with a clear error instead of returning garbage.

## Implementation notes

- One random 96-bit nonce per value; store `nonce|ciphertext|tag` and a key id so the key can be rotated later.
- A key check value (an encrypted known string) detects the wrong key at start-up (AC6).

## Required tests

- `apps/server/test/secrets.test.ts` (AC1, AC2, AC3, AC6)
- `apps/server/test/secrets-roles.test.ts` (AC4, AC5)
