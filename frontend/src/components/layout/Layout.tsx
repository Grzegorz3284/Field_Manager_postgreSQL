// Szablon strony: boczna nawigacja (desktop), dolny pasek (telefon), menu z macierzy uprawnień.
import { NavLink, Outlet, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ROLE_LABELS, can, type CongregationDto, type Permission } from "@fm/shared";
import { api } from "../../utils/api";
import { useMe } from "../../hooks/useSession";
import { Button } from "../common/ui";
import logo from "../../img/logo.svg";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  perm: Permission;
  mobile?: boolean;
}

const NAV: NavItem[] = [
  { to: "my", label: "Moje tereny", icon: "★", perm: "myTerritories.read", mobile: true },
  { to: "assign", label: "Przydział", icon: "＋", perm: "assignment.assign", mobile: true },
  { to: "return", label: "Zwrot", icon: "↩", perm: "assignment.return", mobile: true },
  { to: "territories", label: "Tereny", icon: "▦", perm: "territory.list", mobile: true },
  { to: "users", label: "Głosiciele", icon: "☺", perm: "user.list", mobile: true },
  { to: "groups", label: "Grupy", icon: "◫", perm: "group.read" },
  { to: "todo", label: "Do modyfikacji", icon: "✎", perm: "territory.list" },
  { to: "events", label: "Dziennik zmian", icon: "≡", perm: "events.read" },
  { to: "statistics", label: "Statystyki", icon: "▤", perm: "statistics.read" },
  { to: "settings", label: "Ustawienia zboru", icon: "⚙", perm: "congregation.settings" },
];

export function Layout() {
  const { cid } = useParams();
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const role = me.data?.user.role;
  const congregation = useQuery({
    queryKey: ["congregation", cid],
    queryFn: () => api.get<CongregationDto>(`/congregations/${cid}`),
    enabled: Boolean(cid),
  });
  const items = cid ? NAV.filter((n) => can(role, n.perm)) : [];
  const isSuper = role === "SUPERADMIN";

  async function logout() {
    await api.post("/auth/logout").catch(() => undefined);
    qc.clear();
    navigate("/login", { replace: true });
  }

  const contextName = cid ? (congregation.data?.name ?? "…") : "Wszystkie zbory";

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Nawigacja główna">
        <NavLink to="/" className="brand">
          <img src={logo} alt="" />
          Menadżer Terenów
        </NavLink>
        {items.map((n) => (
          <NavLink key={n.to} to={`/c/${cid}/${n.to}`} className="nav-link">
            <span aria-hidden>{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
        {isSuper ? (
          <NavLink to="/congregations" end className="nav-link">
            <span aria-hidden>⌂</span>
            Zbory
          </NavLink>
        ) : null}
        <div className="nav-spacer" />
        {cid ? (
          <NavLink to={`/c/${cid}/account`} className="nav-link">
            <span aria-hidden>👤</span>
            Moje konto
          </NavLink>
        ) : null}
        <div className="nav-user">
          {me.data?.user.displayName}
          <br />
          {role ? ROLE_LABELS[role] : ""}
        </div>
      </nav>
      <div className="main">
        <header className="topbar">
          <span className="context">{contextName}</span>
          <div className="actions">
            {isSuper && cid ? (
              <Button size="sm" onClick={() => navigate("/congregations")}>
                Zmień zbór
              </Button>
            ) : null}
            <Button size="sm" onClick={logout}>
              Wyloguj
            </Button>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
      {cid ? (
        <nav className="bottom-nav" aria-label="Nawigacja (telefon)">
          {items
            .filter((n) => n.mobile)
            .slice(0, 4)
            .map((n) => (
              <NavLink key={n.to} to={`/c/${cid}/${n.to}`}>
                <span aria-hidden>{n.icon}</span>
                {n.label}
              </NavLink>
            ))}
          <NavLink to={`/c/${cid}/account`}>
            <span aria-hidden>👤</span>
            Konto
          </NavLink>
        </nav>
      ) : null}
    </div>
  );
}
