import { Navigate, Route, Routes, useLocation } from "react-router";
import type { ReactNode } from "react";
import { useMe } from "./hooks/useSession";
import { Layout } from "./components/layout/Layout";
import { Spinner } from "./components/common/ui";
import { LoginPage } from "./components/auth/LoginPage";
import { ChangePasswordPage, AccountPage } from "./components/auth/AccountPages";
import { MyTerritoriesPage } from "./components/my/MyTerritoriesPage";
import { AssignPage } from "./components/assignment/AssignPage";
import { ReturnPage, OverduePage } from "./components/assignment/ReturnPages";
import { TerritoriesPage } from "./components/territory/TerritoriesPage";
import { TerritoryDetailPage } from "./components/territory/TerritoryDetailPage";
import { TerritoryFormPage } from "./components/territory/TerritoryFormPage";
import { UsersPage } from "./components/user/UsersPage";
import { UserDetailPage } from "./components/user/UserDetailPage";
import { UserFormPage } from "./components/user/UserFormPage";
import { GroupsPage } from "./components/group/GroupsPage";
import { EventsPage } from "./components/event/EventsPage";
import { StatisticsPage, TodoPage } from "./components/stats/StatsPages";
import { CongregationsPage, SettingsPage } from "./components/congregation/CongregationPages";
import { PublicTerritoryPage } from "./components/public/PublicTerritoryPage";

function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const loc = useLocation();
  if (me.isPending) return <Spinner />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (me.data.user.mustChangePassword && loc.pathname !== "/password") return <Navigate to="/password" replace />;
  return <>{children}</>;
}

function Home() {
  const me = useMe();
  if (!me.data) return <Navigate to="/login" replace />;
  const { user } = me.data;
  if (user.role === "SUPERADMIN" || !user.congregationId) return <Navigate to="/congregations" replace />;
  return <Navigate to={`/c/${user.congregationId}`} replace />;
}

function CongregationHome() {
  const me = useMe();
  return <Navigate to={me.data?.user.role === "PUBLISHER" ? "my" : "assign"} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/t/:token" element={<PublicTerritoryPage />} />
      <Route path="/public/terrain/:congregationName/:terrainIndex" element={<PublicTerritoryPage />} />
      <Route
        path="/password"
        element={
          <RequireAuth>
            <ChangePasswordPage />
          </RequireAuth>
        }
      />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Home />
          </RequireAuth>
        }
      />
      <Route
        path="/congregations"
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<CongregationsPage />} />
      </Route>
      <Route
        path="/c/:cid"
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<CongregationHome />} />
        <Route path="my" element={<MyTerritoriesPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="assign" element={<AssignPage />} />
        <Route path="return" element={<ReturnPage />} />
        <Route path="overdue" element={<OverduePage />} />
        <Route path="territories" element={<TerritoriesPage />} />
        <Route path="territories/new" element={<TerritoryFormPage />} />
        <Route path="territories/:id" element={<TerritoryDetailPage />} />
        <Route path="territories/:id/edit" element={<TerritoryFormPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="users/new" element={<UserFormPage />} />
        <Route path="users/:id" element={<UserDetailPage />} />
        <Route path="users/:id/edit" element={<UserFormPage />} />
        <Route path="groups" element={<GroupsPage />} />
        <Route path="events" element={<EventsPage />} />
        <Route path="statistics" element={<StatisticsPage />} />
        <Route path="todo" element={<TodoPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
