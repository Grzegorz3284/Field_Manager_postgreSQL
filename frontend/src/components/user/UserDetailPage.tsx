// F18: szczegóły głosiciela – aktualne tereny, historia, akcje administracyjne.
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ROLE_LABELS, canManageUserWithRole, type UserDetail } from "@fm/shared";
import { api } from "../../utils/api";
import { useCan, useCid, useMe } from "../../hooks/useSession";
import {
  Button,
  ConfirmDialog,
  LinkButton,
  Modal,
  PageHeader,
  QueryState,
  TerritoryNumber,
  fmtDate,
  fmtDateTime,
  useToast,
} from "../common/ui";
import { EventList } from "../event/EventList";

export function UserDetailPage() {
  const cid = useCid();
  const { id } = useParams();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState<"archive" | "reset" | "sessions" | null>(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["user", cid, id], queryFn: () => api.get<UserDetail>(`/congregations/${cid}/users/${id}`) });
  const base = `/congregations/${cid}/users/${id}`;
  const done = (msg: string) => () => {
    setConfirm(null);
    void qc.invalidateQueries();
    toast({ kind: "info", message: msg });
  };
  const archive = useMutation({ mutationFn: () => api.post(`${base}/archive`), onSuccess: done("Zarchiwizowano użytkownika.") });
  const restore = useMutation({ mutationFn: () => api.post(`${base}/restore`), onSuccess: done("Przywrócono użytkownika.") });
  const unlock = useMutation({ mutationFn: () => api.post(`${base}/unlock`), onSuccess: done("Konto odblokowane.") });
  const sessions = useMutation({ mutationFn: () => api.post(`${base}/sessions/revoke`), onSuccess: done("Wylogowano ze wszystkich urządzeń.") });
  const reset = useMutation({
    mutationFn: () => api.post<{ temporaryPassword: string }>(`${base}/reset-password`),
    onSuccess: (r) => {
      setConfirm(null);
      setTempPassword(r.temporaryPassword);
    },
  });

  return (
    <QueryState query={q}>
      {(u) => {
        const manageable = me.data && canManageUserWithRole(me.data.user.role, u.role) && u.id !== me.data.user.id;
        return (
          <>
            <PageHeader
              title={u.displayName}
              description={`${ROLE_LABELS[u.role]} · login: ${u.login}${u.groupNumber ? ` · grupa ${u.groupNumber}` : ""}`}
              crumbs={[{ to: `/c/${cid}/users`, label: "Głosiciele" }]}
              actions={
                <>
                  {can("assignment.assign") && u.isActive && !u.archivedAt ? (
                    <LinkButton to={`/c/${cid}/assign?user=${u.id}`} variant="primary">
                      Przydziel teren
                    </LinkButton>
                  ) : null}
                  {can("user.update") && manageable && !u.archivedAt ? <LinkButton to={`/c/${cid}/users/${u.id}/edit`}>Edytuj</LinkButton> : null}
                </>
              }
            />
            <div className="grid-2">
              <section className="panel">
                <h2>Dane</h2>
                <dl className="dl">
                  <dt>Telefon</dt>
                  <dd>{u.phone ?? "–"}</dd>
                  <dt>Konto</dt>
                  <dd>{u.archivedAt ? "zarchiwizowane" : u.isActive ? "aktywne" : "nieaktywne"}</dd>
                  <dt>Ostatnie logowanie</dt>
                  <dd>{fmtDateTime(u.lastLoginAt)}</dd>
                  {u.lockedUntil ? (
                    <>
                      <dt>Blokada</dt>
                      <dd>do {fmtDateTime(u.lockedUntil)}</dd>
                    </>
                  ) : null}
                  {u.notes ? (
                    <>
                      <dt>Notatki</dt>
                      <dd>{u.notes}</dd>
                    </>
                  ) : null}
                </dl>
              </section>
              {manageable && can("user.update") ? (
                <section className="panel">
                  <h2>Administracja kontem</h2>
                  <div className="actions">
                    {can("user.resetPassword") && !u.archivedAt ? <Button onClick={() => setConfirm("reset")}>Resetuj hasło</Button> : null}
                    {u.lockedUntil ? (
                      <Button busy={unlock.isPending} onClick={() => unlock.mutate()}>
                        Odblokuj
                      </Button>
                    ) : null}
                    {can("user.manageSessions") ? <Button onClick={() => setConfirm("sessions")}>Wyloguj ze wszystkich urządzeń</Button> : null}
                    {can("user.archive") && !u.archivedAt ? (
                      <Button variant="danger" disabled={u.current.length > 0} onClick={() => setConfirm("archive")}>
                        Archiwizuj
                      </Button>
                    ) : null}
                    {can("user.archive") && u.archivedAt ? (
                      <Button variant="primary" busy={restore.isPending} onClick={() => restore.mutate()}>
                        Przywróć
                      </Button>
                    ) : null}
                  </div>
                  {u.current.length > 0 && !u.archivedAt ? <p className="small muted">Archiwizacja możliwa po zwrocie wszystkich terenów.</p> : null}
                </section>
              ) : null}
            </div>
            <section className="panel">
              <h2>Tereny teraz ({u.current.length})</h2>
              <AssignmentCards cid={cid} items={u.current} />
            </section>
            <section className="panel">
              <h2>Opracowane tereny ({u.history.length})</h2>
              <AssignmentCards cid={cid} items={u.history} />
            </section>
            {can("events.read") ? (
              <section className="panel">
                <h2>Zmiany dotyczące osoby</h2>
                <EventList cid={cid} filter={{ userId: u.id }} />
              </section>
            ) : null}

            <ConfirmDialog
              open={confirm === "archive"}
              title={`Archiwizować ${u.displayName}?`}
              message="Konto zostanie wyłączone, a historia zachowana. Można to cofnąć."
              danger
              confirmLabel="Archiwizuj"
              busy={archive.isPending}
              error={archive.error}
              onClose={() => setConfirm(null)}
              onConfirm={() => archive.mutate()}
            />
            <ConfirmDialog
              open={confirm === "reset"}
              title="Zresetować hasło?"
              message="Wygenerujemy hasło tymczasowe. Przy logowaniu użytkownik będzie musiał ustawić własne. Wszystkie jego sesje zostaną zakończone."
              confirmLabel="Resetuj"
              busy={reset.isPending}
              error={reset.error}
              onClose={() => setConfirm(null)}
              onConfirm={() => reset.mutate()}
            />
            <ConfirmDialog
              open={confirm === "sessions"}
              title="Wylogować ze wszystkich urządzeń?"
              message="Użytkownik będzie musiał zalogować się ponownie."
              busy={sessions.isPending}
              error={sessions.error}
              onClose={() => setConfirm(null)}
              onConfirm={() => sessions.mutate()}
            />
            <Modal
              open={Boolean(tempPassword)}
              title="Hasło tymczasowe"
              onClose={() => setTempPassword(null)}
              footer={<Button onClick={() => setTempPassword(null)}>Zamknij</Button>}
            >
              <p>Przekaż to hasło osobiście. Nie zostanie wyświetlone ponownie.</p>
              <p className="mono" style={{ fontSize: "1.3rem" }}>
                {tempPassword}
              </p>
            </Modal>
          </>
        );
      }}
    </QueryState>
  );
}

function AssignmentCards({ cid, items }: { cid: string; items: UserDetail["current"] }) {
  if (!items.length) return <p className="muted">Brak.</p>;
  return (
    <div className="cards">
      {items.map((a) => (
        <Link key={a.id} to={`/c/${cid}/territories/${a.territoryId}`} className="card" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="card-head">
            <TerritoryNumber number={a.territoryNumber} category={a.category} small />
            <span className="small muted">{a.source === "legacy" ? "stara aplikacja" : ""}</span>
          </div>
          <div className="card-title">{a.localities.join(", ")}</div>
          <div className="card-meta">
            <span>
              Przydzielony: <b>{fmtDate(a.assignedAt)}</b>
            </span>
            {a.returnedAt ? (
              <span>
                Zwrócony: <b>{fmtDate(a.returnedAt)}</b>
              </span>
            ) : null}
          </div>
        </Link>
      ))}
    </div>
  );
}
