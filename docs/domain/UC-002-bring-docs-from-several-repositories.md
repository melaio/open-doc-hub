---
id: UC-002
name: Bring docs from several repositories
scope: [apps/server/src/git/source.ts, apps/server/src/routes/sources.ts, apps/web/src/manage/SourcesScreen.tsx]
serves: [BR-002]
---
# UC-002 — Bring docs from several repositories

## Intent
- Actor: Workspace owner
- Trigger: a service's docs live in a repository of their own
- Goal: readers find them in the workspace beside every other service's docs

## Main flow
1. (proposed) The owner gives a repository's address, branch and credential, and the folder it is shown at: the root or any other.
2. (proposed) The hub fetches it and shows its pages at that folder, beside those of the other repositories.
3. (proposed) The owner sees every repository of the workspace with its folder, last pull and last error.

## Alternative flows
1a. (proposed) The owner gives a list of repositories that share one token and a parent folder: each is attached at the parent folder plus the repository's name, and the hub says for each one whether it worked.
3a. (proposed) The owner detaches a repository: its pages stay as the workspace's own when no repository is at the root, else they go to the trash. The hub says which before the owner confirms.

## Exceptions
E1. (proposed) The folder has another repository, or is inside or around one that isn't the root's: it is refused and nothing changes.
E2. (proposed) The folder already has pages of the workspace's own: the hub says how many and asks to confirm; once the repository is fetched they go to the trash.
E3. (proposed) The folder already has pages of the root's repository: it is refused, and the hub names the root's repository.
E4. (proposed) The folder is shared with groups or the public: the hub says who will read the repository's pages and asks to confirm.
E5. (proposed) The repository can't be fetched, is too big or lacks the docs folder: the hub says why, and the workspace stays as it was.

## Postconditions
- The other repositories of the workspace and their pages are unchanged.

## Business rules
- **RULE-01** (proposed) A folder of a workspace has at most one repository, and only the root's repository may have others below it.
- **RULE-02** (proposed) A repository's pages take the audience of the folder it is shown at, which is members only unless an owner shared it.
- **RULE-03** (proposed) Only owners attach and detach repositories, and nobody is shown a stored credential.
- **RULE-04** (proposed) A workspace with one repository attached before this change keeps its pages, credential, history and webhook address.

## Acceptance criteria
- **AC1** (proposed) (main, RULE-01) **Given** a repository at the root **When** the owner attaches a second one at services/billing **Then** the content tree shows its pages there and every page of the root as before
- **AC2** (proposed) (main) **Given** a workspace with no repository at the root and two at services/a and services/b **When** a member opens the tree **Then** both are shown in the folder services, beside the workspace's own pages
- **AC3** (proposed) (1a) **Given** three addresses, one of them wrong, a shared token and the parent folder services **When** the owner attaches the list **Then** two are shown at services/<name> and the third is reported with its reason
- **AC4** (proposed) (3a) **Given** no repository at the root **When** the owner detaches services/billing **Then** its pages stay, as the workspace's own
- **AC5** (proposed) (3a) **Given** a repository at the root **When** the owner detaches services/billing **Then** the hub said beforehand its pages go to the trash, and they can be restored from there
- **AC6** (proposed) (E1, RULE-01) **Given** a repository at services/billing **When** the owner attaches another at services/billing, services or services/billing/api **Then** each is refused and nothing changes
- **AC7** (proposed) (E2) **Given** two own pages under services/billing **When** the owner attaches a repository there **Then** they are told of 2 pages and asked, and after confirming the pages are in the trash
- **AC8** (proposed) (E3) **Given** the root's repository has pages under services/billing **When** the owner attaches a repository there **Then** it is refused and names the root's repository
- **AC9** (proposed) (E4, RULE-02) **Given** the folder services is public **When** the owner attaches a repository at services/billing **Then** they are told its pages will be public, and nothing is attached until they confirm
- **AC10** (proposed) (E5) **Given** a repository that can't be reached or is over the size limit **When** the owner attaches it **Then** they see why, and the tree and the other repositories are unchanged
- **AC11** (proposed) (RULE-03) **Given** an editor **When** they attach or detach a repository **Then** they are refused; the list they see has no token or private key
- **AC12** (proposed) (RULE-04) **Given** a hub with a repository attached before the update **When** the new version starts **Then** its pages, credential and sync history are there, and a push to the webhook address stored at the git host is still pulled
- **AC13** (proposed) (main) **Given** several repositories, one of them failing **When** a member opens SCR-MANAGE-SOURCES **Then** each has a row with its folder, address, last pull and last error, and the failing one stands out
