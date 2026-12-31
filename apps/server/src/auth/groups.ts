// US-H5.1: org-wide user groups. Org admins keep them; doc audiences (US-H5.2) name them. A group gives read access
// only: it never carries a role and never shows in a workspace's members. A group may hold users in no workspace.
import { randomUUID } from "node:crypto";
import { and, asc, eq, like, ne, sql } from "drizzle-orm";
import type { Database, Statement } from "../db";
import { idsOf } from "../storage/audience";
import { groupLeaves } from "../storage/editors";
import { HubError } from "../storage/errors";
import { Locks } from "../storage/files";

export const MAX_GROUP_NAME = 60;

/** API-GROUP-LIST: `members` (the count) only for an org admin. */
export interface GroupListed { id: string; name: string; members?: number }
export interface GroupMember { id: string; email: string; name: string; disabled: boolean }
/** API-GROUP-GET: the group with its members, for an org admin. */
export interface Group { id: string; name: string; members: GroupMember[] }

const now = () => new Date().toISOString();
const keyOf = (name: string): string => name.toLowerCase();

/** AC1: 1 to 60 characters once trimmed. */
function groupNameOf(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_GROUP_NAME) throw new HubError(400, `the group name needs 1 to ${MAX_GROUP_NAME} characters`);
  return name;
}

const emailOf = (value: unknown): string => (typeof value === "string" ? value.trim().toLowerCase() : "");

export class GroupService {
  private readonly locks = new Locks();

  constructor(readonly database: Database) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC5 (API-GROUP-LIST): every group by name; with `counts`, how many members each has. */
  async list(counts: boolean): Promise<GroupListed[]> {
    const g = this.t.userGroups;
    const rows = await this.db.select({ id: g.id, name: g.name }).from(g).orderBy(asc(g.nameKey));
    if (!counts) return rows;
    const m = this.t.userGroupMembers;
    const n = await this.db.select({ groupId: m.groupId, n: sql<number | string>`count(*)` }).from(m).groupBy(m.groupId);
    const by = new Map(n.map((r) => [r.groupId, Number(r.n)]));
    return rows.map((r) => ({ ...r, members: by.get(r.id) ?? 0 }));
  }

  /** AC1 (API-GROUP-CREATE): 409 when the name is taken, whatever its case. */
  async create(nameIn: unknown): Promise<Required<GroupListed>> {
    const name = groupNameOf(nameIn);
    return this.locks.run("groups", async () => {
      if (await this.byKey(keyOf(name))) throw new HubError(409, `a group named ${name} already exists`);
      const id = randomUUID();
      await this.db.insert(this.t.userGroups).values({ id, name, nameKey: keyOf(name), createdAt: now() });
      return { id, name, members: 0 };
    });
  }

  /** AC5 (API-GROUP-GET): the group and its members, by email. */
  async get(id: string): Promise<Group> {
    const group = await this.groupOrThrow(id);
    const m = this.t.userGroupMembers;
    const u = this.t.users;
    const rows = await this.db.select({ id: u.id, email: u.email, name: u.name, disabledAt: u.disabledAt }).from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(eq(m.groupId, id))
      .orderBy(asc(u.email));
    return { ...group, members: rows.map((r) => ({ id: r.id, email: r.email, name: r.name, disabled: r.disabledAt !== null })) };
  }

  /** AC3 (API-GROUP-UPDATE): renames; another group's name answers 409, the group's own in another case is fine. */
  async rename(id: string, nameIn: unknown): Promise<{ id: string; name: string }> {
    const name = groupNameOf(nameIn);
    return this.locks.run("groups", async () => {
      await this.groupOrThrow(id);
      const g = this.t.userGroups;
      const [taken] = await this.db.select({ id: g.id }).from(g).where(and(eq(g.nameKey, keyOf(name)), ne(g.id, id)));
      if (taken) throw new HubError(409, `a group named ${name} already exists`);
      await this.db.update(g).set({ name, nameKey: keyOf(name) }).where(eq(g.id, id));
      return { id, name };
    });
  }

  /**
   * AC3 (API-GROUP-DELETE): the group, its memberships and its place in every audience (US-H5.2), in one transaction.
   * An audience that named only this group becomes members — never public, never inherited from a public parent.
   * UC-004/E3: and its place in every folder's editors; a folder that named only this group is then its owners' to edit.
   */
  async remove(id: string): Promise<void> {
    await this.locks.run("groups", async () => {
      await this.groupOrThrow(id);
      const da = this.t.docAudiences;
      const named = (await this.db.select({ workspaceId: da.workspaceId, kind: da.kind, path: da.path, groupIds: da.groupIds }).from(da)
        .where(and(eq(da.audience, "groups"), like(da.groupIds, `%"${id}"%`))))
        .filter((r) => idsOf(r.groupIds).includes(id));
      const audiences: Statement[] = named.map((r) => {
        const rest = idsOf(r.groupIds).filter((g) => g !== id);
        return rest.length
          ? { sql: "UPDATE doc_audiences SET group_ids = ? WHERE workspace_id = ? AND kind = ? AND path = ?", params: [JSON.stringify(rest), r.workspaceId, r.kind, r.path] }
          : { sql: "UPDATE doc_audiences SET audience = 'members', group_ids = '[]' WHERE workspace_id = ? AND kind = ? AND path = ?", params: [r.workspaceId, r.kind, r.path] };
      });
      await this.database.batch([
        ...audiences,
        ...(await groupLeaves(this.database, id)),
        { sql: "DELETE FROM user_group_members WHERE group_id = ?", params: [id] },
        { sql: "DELETE FROM user_groups WHERE id = ?", params: [id] },
      ]);
    });
  }

  /** AC2 (API-GROUP-MEMBER-SET): adds an existing user, in a workspace or not; adding a member again changes nothing. */
  async setMember(id: string, emailIn: unknown): Promise<GroupMember> {
    await this.groupOrThrow(id);
    const email = emailOf(emailIn);
    const u = this.t.users;
    const [user] = await this.db.select({ id: u.id, email: u.email, name: u.name, disabledAt: u.disabledAt }).from(u).where(eq(u.email, email));
    if (!user) throw new HubError(404, `no user ${email}`);
    await this.locks.run(`group:${id}`, async () => {
      if (!(await this.isMember(id, user.id))) {
        await this.db.insert(this.t.userGroupMembers).values({ groupId: id, userId: user.id, addedAt: now() });
      }
    });
    return { id: user.id, email: user.email, name: user.name, disabled: user.disabledAt !== null };
  }

  /** AC2 (API-GROUP-MEMBER-REMOVE): 404 when the user isn't a member. */
  async removeMember(id: string, emailIn: unknown): Promise<void> {
    const group = await this.groupOrThrow(id);
    const email = emailOf(emailIn);
    const u = this.t.users;
    const [user] = await this.db.select({ id: u.id }).from(u).where(eq(u.email, email));
    await this.locks.run(`group:${id}`, async () => {
      if (!user || !(await this.isMember(id, user.id))) throw new HubError(404, `${email} is not in group ${group.name}`);
      const m = this.t.userGroupMembers;
      await this.db.delete(m).where(and(eq(m.groupId, id), eq(m.userId, user.id)));
    });
  }

  private async byKey(key: string): Promise<{ id: string } | undefined> {
    const g = this.t.userGroups;
    const [row] = await this.db.select({ id: g.id }).from(g).where(eq(g.nameKey, key));
    return row;
  }

  private async groupOrThrow(id: string): Promise<{ id: string; name: string }> {
    const g = this.t.userGroups;
    const [row] = await this.db.select({ id: g.id, name: g.name }).from(g).where(eq(g.id, id));
    if (!row) throw new HubError(404, `no group ${id}`);
    return row;
  }

  private async isMember(groupId: string, userId: string): Promise<boolean> {
    const m = this.t.userGroupMembers;
    const [row] = await this.db.select({ userId: m.userId }).from(m).where(and(eq(m.groupId, groupId), eq(m.userId, userId)));
    return !!row;
  }
}
