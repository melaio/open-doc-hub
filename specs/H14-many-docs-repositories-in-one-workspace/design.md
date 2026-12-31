# H14 — Design

## Data model

- New table `docs_sources`: `id` (primary key), `workspace_id`, `mount` (the guide folder; `''` is the root), `seal_id`, then the columns `git_sources` has. Unique on (`workspace_id`, `mount`).
- `git_sources` has `workspace_id` as its primary key, which `ADDED_COLUMNS` can't change. So at start-up each of its rows without a copy is copied to `docs_sources` with `mount = ''` and `id = workspace_id`. `git_sources` is then only read by that copy, and an attached or detached root never brings the old row back: the copy deletes it in the same transaction.
- `seal_id` is the owner id a secret was sealed with (`SecretService.sealSource`), so carried-over tokens and keys still open. Key rotation (`secrets/service.ts:121`) goes over `docs_sources`.
- `git_sync_events` gets `source_id`; rows without one belong to the root. The last 20 are kept per source.

## Files on disk

- The root repository stays at `<ws>/guides/`.
- Any other is cloned to `<ws>/sources/<source id>/`, outside `guides/`. No repository sits inside another one's working tree, so no exclude rules are needed, and attaching or detaching one never deletes another.
- `GuideStore.docsFolder(ws)` becomes a lookup of the workspace's mounts: a guide path goes to the source with the longest matching mount, else to the root. Listing the tree reads each source by ODF and puts it at its mount; folders on the way (`services`) are made up when the root has none.
- Rename, trash, restore and purge of a workspace take `<ws>/sources/` along.

## API/IPC

- API-SOURCE-LIST (new, viewer) `GET /api/workspaces/:ws/sources`: every source with its id, mount and state.
- The existing endpoints take the source: `/api/workspaces/:ws/sources/:source/…` for API-SOURCE-GET, API-SOURCE-DELETE, API-SOURCE-PULL, API-SOURCE-EVENTS, API-SOURCE-WEBHOOK, API-SOURCE-WEBHOOK-GET. API-SOURCE-SET, API-SOURCE-KEY and API-SOURCE-TEST take `mount` in the body.
- The old `/api/workspaces/:ws/source…` paths stay and mean the root: git hosts have that webhook address stored.
- API-SOURCE-SET-MANY (new, owner) `POST /api/workspaces/:ws/sources/many`: `{ parent, token, branch?, folder?, urls }`, at most 100 URLs; the answer lists each URL with its mount or its error. The clones run in the background, 4 at a time.
- `read_guide` and `guide_tree` don't change. `create_guide` and `update_guide` answer the source's mount with the commit.

## Error codes

- 409 with `pages`, `files`: the folder has the workspace's own pages; send `confirm`.
- 409 with `audience`: the folder is shared; send `confirmAudience`.
- 409: the folder is taken, or is inside or around another repository's folder.
- 409: a move, rename or delete of a folder a repository is attached at, or of one that holds such a folder.

## Technical decisions

- Why not nested clones inside the guides folder? → The root repository would see them as untracked repositories, its attach replaces the whole folder, and a repository whose docs are in a subfolder couldn't be shown at its mount.
- How does a move between repositories stay safe? → The page is written and committed in the destination first, then removed from its old place. When the second step fails the page is in both; it is never in neither. Both queues are taken in the order of the source ids, so two moves can't block each other.
- What if the root repository gets files under a mounted folder? → The mounted repository wins and the source shows a warning; the files stay in the root repository.
- H12's read-only source (US-H12.4) → a setting per source. If it is built first, the flag is carried over with the row.

## Risks

- `GuideStore` assumes one real docs root in its path checks. Each mount needs its own check that a path or a symlink can't leave its clone.
- A backup must hold `<ws>/sources/`: say so in the README.
