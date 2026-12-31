# H15 — Design

## Data model

- New table `folder_editors`: `workspace_id`, `path` (a guide folder ending in `/`, as in `doc_audiences`), `group_ids` (JSON), `updated_by`, `updated_at`; primary key (`workspace_id`, `path`).
- Deleting a group removes it from the lists. A list left empty stays and means owners only, so deleting a group never opens a folder to everyone.

## API/IPC

- API-FOLDER-EDITORS-GET (viewer) and API-FOLDER-EDITORS-SET (owner), `/api/workspaces/:ws/guide-editors?folder=…`: the folder's own groups, the effective ones and the folder they come from. `groups: null` removes the limit.
- API-GUIDE-TREE marks each folder and page the caller can't edit with `editable: false`.
- The check is in `GuideStore`'s write path, beside `gitWork`, and takes the principal rather than a user id: the routes, the MCP tools, asset uploads and restores from the trash all pass there. The hub's own writes (attach, pull) don't.

## Error codes

- 403 `only <groups> and owners edit <folder>`: a write in a limited folder.

## Technical decisions

- Which limit counts? → The nearest folder's, as for audiences; it replaces the one above and doesn't add to it.
- Whose groups does an API token have? → Its user's, read at each call. A token with the editor role, whoever's it is, isn't exempt as an owner: the token's role counts.
- What does a move need? → Rights at both ends. Moving a folder needs rights on every limited folder in it.

## Risks

- Renaming a folder must carry its limit along, as `guideMoved` does for audiences; otherwise a rename would remove it.
