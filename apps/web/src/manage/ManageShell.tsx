// SCR-MANAGE-SHELL — one place to manage a workspace (US-H7.1): the top bar, the left sidebar and the section in the URL
// (`/w/:ws/manage/<section>`, Content by default). A group reader, a non-member and a section the caller can't see get
// SCR-NOT-FOUND (AC3, AC4). (API-WORKSPACE-LIST)
import { Outlet, useMatch, useParams } from "react-router-dom";
import * as api from "../api";
import { InShell, Layout } from "../Layout";
import { Screen } from "../Screen";
import { NotFound } from "../screens/NotFound";
import { useSession } from "../session";
import { atLeast, useLoad } from "../util";
import { ManageSidebar, sectionsFor } from "./ManageSidebar";

export function ManageShell() {
  const { ws = "" } = useParams();
  const section = useMatch("/w/:ws/manage/:section/*")?.params.section;
  const { user } = useSession();
  const admin = !!user?.admin;
  // Asked again on each section: a transfer or a role change in one shows in the sidebar of the next.
  const workspace = useLoad<api.Workspace | null>(async () => (await api.listWorkspaces()).find((w) => w.name === ws) ?? null, [ws, section]);
  const current = sectionsFor(admin).find((s) => s.id === section);
  const crumbs = [{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Manage" }, ...(current ? [{ label: current.label }] : [])];

  if (workspace.error) {
    return (
      <Screen id="SCR-MANAGE-SHELL">
        <Layout crumbs={crumbs}><p className="error" role="alert">{workspace.error}</p></Layout>
      </Screen>
    );
  }
  if (workspace.data === undefined) return <p className="loading">Loading…</p>;
  const role = workspace.data?.role;
  if (!atLeast(role, "viewer") || (section && !current)) return <NotFound />;
  return (
    <Screen id="SCR-MANAGE-SHELL" badgeLeft>
      <Layout crumbs={crumbs} role={role} side={<ManageSidebar ws={ws} role={role} admin={admin} />}>
        <InShell.Provider value={true}><Outlet /></InShell.Provider>
      </Layout>
    </Screen>
  );
}
