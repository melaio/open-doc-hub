---
id: US-H3.7
title: Secret key rotation
fr: FR-H3.3
persona: ADMIN
priority: S
status: done
after: [US-H3.6]
touches: [apps/server/src/secrets/cipher.ts, apps/server/src/secrets/service.ts, apps/server/src/config.ts, apps/server/src/main.ts, .env.example, README.md]
---
# US-H3.7 — Secret key rotation

> [H3](spec.md) · **FR-H3.3 Env and secrets** — the key id stored with each value (US-H1.4) is used to rotate.

## User story

As an admin running the hub, I want to replace `HUB_SECRET_KEY` without losing any secret, so that I can rotate the key on schedule or after a leak.

## Acceptance criteria

- [x] **AC1** Starting with a new `HUB_SECRET_KEY` and the old one in `HUB_SECRET_KEY_PREVIOUS` re-seals every env and workspace secret with the new key in one transaction and logs how many were re-sealed.
- [x] **AC2** After the rotation, a restart with only the new key runs and reveals every secret; a restart with only the old key fails with the clear error of US-H1.4/AC6.
- [x] **AC3** If re-sealing fails part-way, nothing is changed and the hub refuses to start with an error naming the step.
- [x] **AC4** `HUB_SECRET_KEY_PREVIOUS` that matches no stored key fails at start-up with a clear error; README and `.env.example` describe the procedure.

## Required tests

- `apps/server/test/key-rotation.test.ts` (AC1–AC4)
