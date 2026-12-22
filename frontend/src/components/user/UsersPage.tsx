import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ROLE_LABELS } from "@fm/shared";
import { useGroups, useUsers } from "../../hooks/useApi";
import { useCan, useCid } from "../../hooks/useSession";
import { Empty, Field, LinkButton, PageHeader, QueryState, toCsv, saveText, Button } from "../common/ui";
import { useDebounced } from "../../hooks/useDebounced";

/** F16: lista głosicieli – sortowanie po liczbie terenów, wyróżnienie osób bez terenu. */
export function UsersPage() {
  const cid = useCid();
  const can = useCan();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [groupId, setGroupId] = useState("");
  const [archived, setArchived] = useState(false);
  const groups = useGroups(cid);
  const list = useUsers(cid, { q: useDebounced(q), groupId: groupId || undefined, archived });
  return (
    <>
      <PageHeader
        title="Głosiciele"
        actions={
          <>
            {list.data ? (
              <Button
                onClick={() =>
                  saveText(
                    toCsv([
                      ["Imię i nazwisko", "Login", "Rola", "Grupa", "Telefon", "Tereny"],
                      ...list.data.map((u) => [u.displayName, u.login, ROLE_LABELS[u.role], u.groupNumber, u.phone, u.openAssignments]),
                    ]),
                    "glosiciele.csv",
                  )
                }
              >
                Eksport CSV
              </Button>
            ) : null}
            {can("user.create") ? (
              <LinkButton to={`/c/${cid}/users/new`} variant="primary">
                Dodaj głosiciela
              </LinkButton>
            ) : null}
          </>
        }
      />
      <div className="filters">
        <Field label="Szukaj">{(p) => <input {...p} className="input" value={q} onChange={(e) => setQ(e.target.value)} />}</Field>
        <Field label="Grupa">
          {(p) => (
            <select {...p} className="select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">Wszystkie</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  Grupa {g.number}
                  {g.name ? ` – ${g.name}` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Pokaż zarchiwizowanych
        </label>
      </div>
      <QueryState query={list}>
        {(users) =>
          users.length === 0 ? (
            <Empty>Nie znaleziono głosicieli.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack">
                <thead>
                  <tr>
                    <th>Lp.</th>
                    <th>Imię i nazwisko</th>
                    <th>Grupa</th>
                    <th>Rola</th>
                    <th>Tereny teraz</th>
                    <th>Telefon</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {users.map((u, i) => (
                    <tr key={u.id} className={u.archivedAt || !u.isActive ? "muted" : undefined}>
                      <td data-label="Lp.">{i + 1}</td>
                      <td data-label="Imię i nazwisko">
                        <Link to={`/c/${cid}/users/${u.id}`}>{u.displayName}</Link>
                        {!u.isActive ? <span className="badge"> nieaktywny</span> : null}
                        {u.archivedAt ? <span className="badge"> zarchiwizowany</span> : null}
                        {u.lockedUntil ? <span className="badge danger"> zablokowany</span> : null}
                      </td>
                      <td data-label="Grupa">{u.groupNumber ?? "–"}</td>
                      <td data-label="Rola">{ROLE_LABELS[u.role]}</td>
                      <td data-label="Tereny">
                        {u.openAssignments === 0 ? <span className="badge danger">0</span> : u.openAssignments}
                      </td>
                      <td data-label="Telefon">{u.phone ?? "–"}</td>
                      <td>
                        {u.isActive && !u.archivedAt && can("assignment.assign") ? (
                          <Button size="sm" onClick={() => navigate(`/c/${cid}/assign?user=${u.id}`)}>
                            Przydziel teren
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </QueryState>
    </>
  );
}
