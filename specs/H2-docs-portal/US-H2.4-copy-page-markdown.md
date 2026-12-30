---
id: US-H2.4
title: Copy page, Markdown view and llms.txt
fr: FR-H2.3
persona: USER
priority: S
status: done
after: [US-H2.1, US-H2.3]
touches: [apps/server/src/routes/markdown.ts, apps/web/src/portal/CopyPage.tsx, apps/server/test/markdown.test.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/test/roles.test.ts, README.md, .env.example, apps/web/src/portal/CopyPage.test.tsx, apps/web/src/portal/api.ts, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/portal/portal.css, apps/web/vite.config.ts, melaio-one/app_beepost_hub.go, melaio-one/app_beepost_hub_test.go, melaio-one/app_service.go, melaio-one/frontend/src/lib/beequest/hubopen.ts, melaio-one/frontend/src/App.tsx, melaio-one/frontend/src/lib/types.ts, melaio-one/frontend/src/lib/ipc.ts, melaio-one/frontend/src/mock/api.ts]
---
# US-H2.4 — Copy page, Markdown view and llms.txt

> [H2](spec.md) · **FR-H2.3 Reading and finding** — every docs page can be copied or opened as Markdown, for people and for AI tools.

## User story

As a developer, I want to copy a docs page as Markdown or open it in an AI assistant, so that I can ask questions about our private docs without retyping them.

## Acceptance criteria

- [x] **AC1** Guide and API Reference pages show a split Copy page button: the left part copies the page as Markdown (also `⌘⇧C`) and shows "✓ Copied" for 2 s; the right part opens the menu drawn in SCR-GUIDE-DETAIL.
- [x] **AC2** View as Markdown opens `<page url>.md` (API-PAGE-MARKDOWN), served as `text/markdown`, with the same permission check as the page.
- [x] **AC3** Open in ChatGPT, Claude or Perplexity first copies the page's Markdown, then opens the assistant with a prompt that says the page is in the clipboard; the page URL is not the only thing sent, since the hub is private.
- [x] **AC4** Open in Melaio opens the page's requests in Melaio through its deep link.
- [x] **AC5** `GET /llms.txt` (API-LLMS-TXT) lists, for the signed-in user or API token, the title and `.md` URL of every page they can read.
- [x] **AC6** With `HUB_AI_LINKS=off` the three assistant entries are hidden; Copy page and View as Markdown stay.

## Implementation notes

- Guides return their file's Markdown; API Reference pages return Markdown built by `packages/openapi` (US-H2.3).
- Use the vendors' official SVG icons in the menu.

## Required tests

- `apps/server/test/markdown.test.ts`: `.md` and `llms.txt` for a member, a non-member and an API token (AC2, AC5)
- Vitest + Testing Library for the menu and `HUB_AI_LINKS` (AC1, AC3, AC6)

## Decisions

- 2026-12-03 · US-H2.4/AC4 says "Open in Melaio opens the page's requests through its deep link", but Melaio (melaio-one/app_service.go queueURL) only handles melaio://open, terminal, docs, specs, vault and libraries. It has no link that opens Beepost requests from a hub. How should I handle AC4? → hiện tại chưa mở in app dc hả, lẽ ra được rồi chứ
- 2026-12-03 · Mình đã kiểm tra melaio-one: queueURL (app_service.go:3488) chỉ nhận melaio://open?path=<file cục bộ>, terminal, docs, specs, vault, libraries; app_go chỉ mở màn Beepost theo id item đã có trong máy. Không có link nào để Melaio mở request từ một hub (cần URL hub + token để tải notebook). Vậy AC4 làm thế nào? → Làm luôn phía Melaio
