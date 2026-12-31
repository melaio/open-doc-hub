---
id: UC-003
name: Change a page in its own repository
scope: [apps/server/src/git/source.ts, apps/server/src/git/queue.ts, apps/server/src/storage/guides.ts, apps/web/src/manage/ContentScreen.tsx]
serves: [BR-002]
---
# UC-003 — Change a page in its own repository

## Intent
- Actor: Editor
- Trigger: a page is wrong or missing
- Goal: the change is in the hub and in the repository the page belongs to, whichever side it was made on

## Main flow
1. (proposed) The editor changes, adds or deletes a page on the web or through MCP.
2. (proposed) The hub commits it in the page's repository, in the editor's name, and pushes it there.
3. (proposed) The answer says which repository took the change.

## Alternative flows
1a. (proposed) The change is pushed to a repository from elsewhere: the hub pulls that repository, by its webhook, the schedule or a button, and shows the change.
1b. (proposed) The editor moves a page to a folder of another repository: it is added there and removed from its old one, one commit in each.

## Exceptions
E1. (proposed) A repository can't be reached: its pages stay readable, a change to them is kept and pushed later, and the other repositories go on as normal.
E2. (proposed) The editor moves, renames or deletes a folder where a repository is attached, or one that holds such a folder: it is refused, and the hub says which repository is there.
E3. (proposed) A move between repositories fails halfway: the page is still in at least one of them, and the editor is told where.
E4. (proposed) The root's repository gets pages in a folder where another repository is shown: the attached one is shown, and the root's repository has a warning that names the folder.

## Postconditions
- Repositories the change is not about have no new commit.

## Business rules
- **RULE-01** (proposed) A change to a page is committed only in the repository that page is shown from.
- **RULE-02** (proposed) Work on one repository never waits for work on another, except for a move between the two.
- **RULE-03** (proposed) A webhook call pulls only the repository it is signed for.

## Acceptance criteria
- **AC1** (proposed) (main, RULE-01) **Given** repositories at the root and at services/billing **When** an editor saves services/billing/setup on the web **Then** the billing repository has one new commit in the editor's name and the root's has none
- **AC2** (proposed) (main, RULE-01) **Given** the same **When** an AI tool with an editor token creates services/billing/faq **Then** it is committed and pushed to the billing repository, and the answer names it
- **AC3** (proposed) (1a, RULE-03) **Given** two repositories with a webhook each **When** a push to the first calls its webhook **Then** only the first is pulled, its page changes in the hub and in search, and a call signed with the other's secret is refused
- **AC4** (proposed) (1b) **Given** a page in the root's repository **When** the editor moves it to services/billing **Then** it is in the billing repository and gone from the root's, and its audience, comments and old address follow as in a move inside one repository
- **AC5** (proposed) (E1, RULE-02) **Given** one repository that hangs until its time limit **When** a page of another is saved and pulled **Then** both finish without waiting for it
- **AC6** (proposed) (E1) **Given** an unreachable repository **When** an editor saves one of its pages **Then** the change is kept, the editor is told it isn't pushed yet, and it is pushed once the repository is back
- **AC7** (proposed) (E2) **Given** a repository at services/billing **When** an editor renames, moves or deletes services/billing or services **Then** it is refused with that repository named, and no file changes
- **AC8** (proposed) (E3) **Given** a move between repositories **When** removing the page from its old place fails **Then** the page is in the new repository, still in the old one, and the editor is told so
- **AC9** (proposed) (E4) **Given** a repository at services/billing **When** a pull of the root's brings services/billing/old.md **Then** the billing repository's pages are shown, old.md is not, and the root's repository shows a warning with the folder
