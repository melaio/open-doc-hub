---
id: UC-004
name: Limit who edits a folder
scope: [apps/server/src/storage/editors.ts, apps/server/src/routes/editors.ts, apps/web/src/manage/ContentTree.tsx]
serves: [BR-003]
---
# UC-004 — Limit who edits a folder

## Intent
- Actor: Workspace owner
- Trigger: a service's docs should be changed only by the team that owns the service
- Goal: other editors read that folder but can't change it

## Main flow
1. The owner picks a guide folder and the groups that may edit it.
2. Editors in one of those groups, and owners, change the folder's pages as before.
3. Other editors read the pages and see who edits them, with no way to edit.

## Alternative flows
1a. The owner sets other groups on a folder below: there, those groups count instead.
1b. The owner removes the limit: the folder follows the one above, else every editor may edit it.

## Exceptions
E1. An editor outside the groups writes in the folder through the API or an AI tool: it is refused with the groups that may, and nothing changes.
E2. An editor moves a page or folder into or out of a folder they can't edit: it is refused and nothing moves.
E3. A chosen group is deleted: the folder stays limited to the groups left, or to owners when none is.

## Postconditions
- Who reads the folder is unchanged.

## Business rules
- **RULE-01** A folder's groups only narrow who edits: someone who isn't an editor of the workspace can't edit through a group.
- **RULE-02** The limit of the nearest folder counts, for every page below it.
- **RULE-03** An API token edits a limited folder only when its user is in one of the groups or the token has the owner role.
- **RULE-04** Pulling a repository updates a limited folder whoever wrote the commit.

## Acceptance criteria
- **AC1** (main) **Given** services/billing limited to Billing team **When** an editor in that group and one outside it each save a page there **Then** the first is saved and the second refused, and both can still read it
- **AC2** (1a, RULE-02) **Given** services limited to Platform and services/billing to Billing team **When** a Platform editor saves under services/billing **Then** they are refused, and they can save under services/search
- **AC3** (1b) **Given** a limited folder **When** the owner removes the limit **Then** every editor can edit it on the next request
- **AC4** (E1, RULE-03) **Given** an editor token of a user outside the group **When** an AI tool creates, updates or deletes a guide there **Then** it is told which groups may, and nothing changes; an owner's editor token is refused too
- **AC5** (E1) **Given** the same user **When** they upload an image, make a folder or restore a page from the trash there **Then** each is refused
- **AC6** (E2) **Given** a page outside the folder and one inside **When** an editor outside the group moves the first in or the second out **Then** both moves are refused and both pages stay
- **AC7** (E3) **Given** a folder limited to one group **When** an org admin deletes the group **Then** only owners can edit the folder
- **AC8** (RULE-01) **Given** a viewer in Billing team **When** they save a page in the folder **Then** they are refused
- **AC9** (RULE-04) **Given** a limited folder of an attached repository **When** a commit pushed from elsewhere is pulled **Then** the page changes in the hub
- **AC10** (main) **Given** an editor outside the group on SCR-MANAGE-CONTENT **When** they open a page of the folder **Then** they see who edits it, and no edit, new, move or delete action
- **AC11** (main, 1b) **Given** an owner on SCR-MANAGE-CONTENT **When** they open a folder's menu **Then** they can choose its groups or remove the limit, and an editor has no such choice
- **AC12** (main, RULE-02) **Given** a limited folder **When** an owner renames or moves it **Then** its limit goes with it
