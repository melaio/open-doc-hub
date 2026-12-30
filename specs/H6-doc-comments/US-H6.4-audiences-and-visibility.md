---
id: US-H6.4
title: Comments under H5 audiences
fr: FR-H6.2
persona: USER
priority: M
status: done
after: [US-H6.1]
touches: [apps/server/src/storage/comments.ts, apps/server/src/routes/comments.ts, apps/server/src/storage/audience.ts, apps/server/src/auth/roles.ts, apps/server/test/comments-access.test.ts, apps/server/test/roles.test.ts]
---
# US-H6.4 — Comments under H5 audiences

> [H6](spec.md) · **FR-H6.2 Access** — partners can talk, nothing private leaks.

## User story

As a workspace owner, I want group readers to comment on the docs shared with them without seeing our internal discussion or any hidden page, so that I can collect partner feedback safely.

## Acceptance criteria

- [x] **AC1** Every comment endpoint on a page the caller may not read answers the same 404 as on a missing page; a test compares both bodies.
- [x] **AC2** A group reader can create, reply, resolve and list threads only on pages whose effective audience includes their group, and never on notebooks.
- [x] **AC3** A thread a member opens is `members` by default and `shared` when marked so; a group reader's thread is always `shared`; group readers never receive `members` threads in lists or counts.
- [x] **AC4** A signed-out visitor gets 401 from every comment endpoint, also on a public page, and the public page HTML holds no comment data.
- [x] **AC5** When a page's audience narrows, threads and counts disappear at once for callers who lost access; a test changes an audience and lists again.

## Implementation notes

- Reuse US-H5.3's effective-audience resolver; filter in the query, not after it, so counts stay right.

## Required tests

- `apps/server/test/comments-access.test.ts` (AC1–AC5)
