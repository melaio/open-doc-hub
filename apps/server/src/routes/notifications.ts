// US-H6.5: the caller's notifications (SCR-NOTIFY-BELL), across their workspaces. For sessions only: an API token reaches
// one workspace.
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { AuthService, Principal } from "../auth/service";
import { ALL, type AudienceStore } from "../storage/audience";
import type { NotificationStore, SightIn } from "../storage/notifications";

type Options = { notifications: NotificationStore; auth: AuthService; audiences: Pick<AudienceStore, "readerSight"> };

export const notificationRoutes: FastifyPluginAsync<Options> = async (app, { notifications, auth, audiences }) => {
  /** What the caller reads in a workspace, as the access check finds it (auth/hook.ts). */
  const sightIn = (who: Principal): SightIn => async (ws) => ((await auth.roleIn(who, ws)) ? ALL : audiences.readerSight(who.user.id, ws));

  // API-NOTIFY-LIST — { unread, notifications }: newest first, at most 50; unread counts all of them. One whose page or
  // thread the caller can no longer read is in neither (AC4)
  app.get("/api/notifications", { config: { apiId: "API-NOTIFY-LIST" } }, async (req) => {
    const who = principalOf(req);
    return notifications.list(who.user.id, sightIn(who));
  });

  // API-NOTIFY-READ — { id } marks one read, { all: true } every one the caller can read; answers the new { unread } (AC4)
  app.post<{ Body: Record<string, unknown> | null | undefined }>("/api/notifications/read", { config: { apiId: "API-NOTIFY-READ" } }, async (req) => {
    const who = principalOf(req);
    return notifications.markRead(who.user.id, req.body ?? {}, sightIn(who));
  });
};
