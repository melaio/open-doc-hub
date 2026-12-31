// Routes of the web UI (US-H1.6). Each screen's file names its SCR-… ID. The hub is a docs site: Guides and API
// Reference, plus the Manage shell (SCR-MANAGE-SHELL, US-H7.1) and the OpenAPI import, and Beepost on the web
// (SCR-BEEPOST-TOOL) that Run in Beepost opens; Open in Melaio still opens the desktop app.
import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom";
import { enc, listWorkspaces } from "./api";
import { HubBrandProvider } from "./brand";
import { ImportOpenApi } from "./collections/ImportOpenApi";
import { ContentScreen } from "./manage/ContentScreen";
import { FeedbackScreen } from "./manage/FeedbackScreen";
import { ManageOverview } from "./manage/ManageOverview";
import { ManageShell } from "./manage/ManageShell";
import { SourcesScreen } from "./manage/SourcesScreen";
import { SpecReposScreen } from "./manage/SpecReposScreen";
import { ApiReference } from "./portal/ApiReference";
import { ApiRefPage } from "./portal/apiref/ApiRefPage";
import { CommentInbox } from "./portal/comments/CommentInbox";
import { GuideDetail } from "./portal/GuideDetail";
import { AccountForges } from "./screens/AccountForges";
import { AccountTokens } from "./screens/AccountTokens";
import { AdminBranding } from "./screens/AdminBranding";
import { AdminGroups } from "./screens/AdminGroups";
import { AdminUserDetail } from "./screens/AdminUserDetail";
import { AdminUsers } from "./screens/AdminUsers";
import { Login } from "./screens/Login";
import { WorkspaceEnv } from "./screens/WorkspaceEnv";
import { WorkspaceList } from "./screens/WorkspaceList";
import { WorkspaceMembers } from "./screens/WorkspaceMembers";
import { WorkspaceSettings } from "./screens/WorkspaceSettings";
import { WorkspaceTrash } from "./screens/WorkspaceTrash";
import { PublicDocs } from "./public/PublicDocs";
import { SpecList } from "./specs/SpecList";
import { SpecPage } from "./specs/SpecPage";
import { SpecPull } from "./specs/SpecPull";
import { SpecPulls } from "./specs/SpecPulls";
import { SessionProvider, useSession } from "./session";
import { atLeast, useLoad } from "./util";

// SCR-BEEPOST-TOOL carries Melaio's Beepost (CodeMirror included): its own bundle, loaded when it opens.
const BeepostTool = lazy(() => import("./beepost/BeepostTool").then((m) => ({ default: m.BeepostTool })));

function BeepostRoute() {
  return (
    <Suspense fallback={<p className="loading">Loading…</p>}>
      <BeepostTool />
    </Suspense>
  );
}

/** A workspace opens on its docs. */
function ToGuides() {
  const { ws = "" } = useParams();
  return <Navigate to={`/w/${enc(ws)}/guides`} replace />;
}

/** An old collection link opens that collection's API Reference. */
function ToApiRef() {
  const { ws = "", col = "" } = useParams();
  return <Navigate to={`/w/${enc(ws)}/c/${enc(col)}/api`} replace />;
}

/** US-H7.1/AC2: a management screen's old URL opens its section of SCR-MANAGE-SHELL. */
function ToManage({ section }: { section: string }) {
  const { ws = "" } = useParams();
  return <Navigate to={`/w/${enc(ws)}/manage/${section}`} replace />;
}

/**
 * US-H7.1/AC2: /trash names no workspace, so it opens in the shell of the caller's first one. With none left the screen
 * stands alone: a deleted workspace is restored from there.
 */
function ToTrash() {
  const workspaces = useLoad(listWorkspaces, []);
  if (!workspaces.data && !workspaces.error) return <p className="loading">Loading…</p>;
  const first = workspaces.data?.find((w) => atLeast(w.role, "viewer"));
  return first ? <Navigate to={`/w/${enc(first.name)}/manage/trash`} replace /> : <WorkspaceTrash />;
}

function SignedIn() {
  const { user } = useSession();
  const location = useLocation();
  if (user === undefined) return <p className="loading">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** US-H12.5: the site whose own domain this is, as the hub names it in index.html ("": not public); undefined on the hub's own host. */
const ownSite = (): string | undefined => document.querySelector('meta[name="hub-site"]')?.getAttribute("content") ?? undefined;

export function App() {
  const own = ownSite();
  // US-H12.5/AC3: SCR-PUBLIC-DOCS only: no sign-in and none of the app's screens.
  if (own !== undefined) {
    return (
      <SessionProvider>
        <HubBrandProvider>
          <Routes>
            <Route path="/*" element={<PublicDocs own={own} />} />
          </Routes>
        </HubBrandProvider>
      </SessionProvider>
    );
  }
  return (
    <SessionProvider>
      <HubBrandProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        {/* US-H5.4: SCR-PUBLIC-DOCS, for anyone; the app's own paths rank above it. */}
        <Route path="/:site/*" element={<PublicDocs />} />
        <Route element={<SignedIn />}>
          <Route path="/" element={<WorkspaceList />} />
          <Route path="/w/:ws" element={<ToGuides />} />
          <Route path="/w/:ws/c/:col" element={<ToApiRef />} />
          <Route path="/w/:ws/c/:col/*" element={<ToApiRef />} />
          {/* US-H2.2: SCR-COLLECTION-IMPORT-OPENAPI */}
          <Route path="/w/:ws/c/:col/openapi" element={<ImportOpenApi />} />
          {/* US-H2.3: SCR-APIREF-OVERVIEW and SCR-APIREF-ENDPOINT (/api/<METHOD>/<path>) */}
          <Route path="/w/:ws/c/:col/api" element={<ApiRefPage />} />
          <Route path="/w/:ws/c/:col/api/*" element={<ApiRefPage />} />
          {/* SCR-BEEPOST-TOOL: /beepost/<notebook file> */}
          <Route path="/w/:ws/c/:col/beepost" element={<BeepostRoute />} />
          <Route path="/w/:ws/c/:col/beepost/*" element={<BeepostRoute />} />
          {/* US-H7.1: SCR-MANAGE-SHELL; it lists its sections in manage/ManageSidebar.tsx and guards Users and Groups */}
          <Route path="/w/:ws/manage" element={<ManageShell />}>
            {/* US-H7.8: SCR-MANAGE-OVERVIEW, where the shell opens */}
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<ManageOverview />} />
            {/* US-H7.2: SCR-MANAGE-CONTENT: /content/<page> */}
            <Route path="content/*" element={<ContentScreen />} />
            {/* US-H9.1: SCR-MANAGE-FEEDBACK */}
            <Route path="feedback" element={<FeedbackScreen />} />
            <Route path="sources" element={<SourcesScreen />} />
            {/* US-H11.2: SCR-MANAGE-SPECREPOS */}
            <Route path="spec-repos" element={<SpecReposScreen />} />
            <Route path="members" element={<WorkspaceMembers />} />
            {/* US-H3.5: SCR-WORKSPACE-ENV */}
            <Route path="env" element={<WorkspaceEnv />} />
            {/* US-H3.2: SCR-WORKSPACE-TRASH */}
            <Route path="trash" element={<WorkspaceTrash />} />
            <Route path="settings" element={<WorkspaceSettings />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="groups" element={<AdminGroups />} />
            {/* US-H10.3: SCR-ADMIN-BRANDING */}
            <Route path="branding" element={<AdminBranding />} />
          </Route>
          <Route path="/w/:ws/members" element={<ToManage section="members" />} />
          <Route path="/w/:ws/settings" element={<ToManage section="settings" />} />
          <Route path="/w/:ws/env" element={<ToManage section="env" />} />
          {/* US-H2.1: the docs portal */}
          <Route path="/w/:ws/guides" element={<GuideDetail />} />
          <Route path="/w/:ws/guides/*" element={<GuideDetail />} />
          <Route path="/w/:ws/api" element={<ApiReference />} />
          <Route path="/w/:ws/api/*" element={<ApiReference />} />
          {/* US-H6.7: SCR-COMMENT-INBOX */}
          <Route path="/w/:ws/comments" element={<CommentInbox />} />
          {/* US-H11.3: SCR-SPEC-LIST: /specs/<repository>?branch=<branch> */}
          <Route path="/w/:ws/specs" element={<SpecList />} />
          <Route path="/w/:ws/specs/:repo" element={<SpecList />} />
          {/* US-H11.5: SCR-SPEC-PULLS */}
          <Route path="/w/:ws/specs/:repo/pulls" element={<SpecPulls />} />
          {/* US-H11.6: SCR-SPEC-PULL */}
          <Route path="/w/:ws/specs/:repo/pulls/:number" element={<SpecPull />} />
          {/* US-H11.4: SCR-SPEC-DETAIL, SCR-SPEC-STORY and SCR-SPEC-DOC, by the file's path in the repository */}
          <Route path="/w/:ws/specs/:repo/specs/*" element={<SpecPage />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          {/* US-H3.3: SCR-ADMIN-USER-DETAIL */}
          <Route path="/admin/users/:id" element={<AdminUserDetail />} />
          {/* US-H5.1: SCR-ADMIN-GROUPS */}
          <Route path="/admin/groups" element={<AdminGroups />} />
          {/* US-H10.3: SCR-ADMIN-BRANDING */}
          <Route path="/admin/branding" element={<AdminBranding />} />
          {/* US-H3.4: SCR-ACCOUNT-TOKENS */}
          <Route path="/account/tokens" element={<AccountTokens />} />
          {/* US-H11.7: SCR-ACCOUNT-FORGES */}
          <Route path="/account/forges" element={<AccountForges />} />
          <Route path="/trash" element={<ToTrash />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </HubBrandProvider>
    </SessionProvider>
  );
}
