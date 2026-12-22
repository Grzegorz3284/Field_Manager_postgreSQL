// U7: szczegóły terenu – mapa, „nie zachodzić”, historia przydziałów i oś czasu zdarzeń.
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CATEGORY_LABELS, type DnvEntryDto, type TerritoryDetail } from "@fm/shared";
import { api } from "../../utils/api";
import { copyToClipboard } from "../../utils/browser";
import { useCan, useCid, useMe } from "../../hooks/useSession";
import {
  Button,
  ConfirmDialog,
  ErrorAlert,
  Field,
  LinkButton,
  PageHeader,
  QueryState,
  StatusBadge,
  TerritoryNumber,
  fmtDate,
  useToast,
} from "../common/ui";
import { EventList } from "../event/EventList";

export function TerritoryDetailPage() {
  const cid = useCid();
  const { id } = useParams();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const q = useQuery({
    queryKey: ["territory", cid, id],
    queryFn: () => api.get<TerritoryDetail>(`/congregations/${cid}/territories/${id}`),
  });
  const refresh = () => qc.invalidateQueries();
  const archive = useMutation({
    mutationFn: () => api.post(`/congregations/${cid}/territories/${id}/archive`),
    onSuccess: () => {
      setConfirmArchive(false);
      toast({ kind: "info", message: "Teren zarchiwizowany." });
      void refresh();
      navigate(`/c/${cid}/territories`);
    },
  });
  const restore = useMutation({
    mutationFn: () => api.post(`/congregations/${cid}/territories/${id}/restore`),
    onSuccess: () => void refresh(),
    onError: (e) => toast({ kind: "error", message: e.message }),
  });

  return (
    <QueryState query={q}>
      {(t) => {
        const publicUrl = t.publicToken ? `${window.location.origin}/t/${t.publicToken}` : null;
        const isMine = t.current?.userId === me.data?.user.id;
        return (
          <>
            <PageHeader
              docTitle={`Teren ${t.number}`}
              title={
                <span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}>
                  <TerritoryNumber number={t.number} category={t.category} /> {t.localities.join(", ")}
                </span>
              }
              crumbs={can("territory.list") ? [{ to: `/c/${cid}/territories`, label: "Tereny" }] : [{ to: `/c/${cid}/my`, label: "Moje tereny" }]}
              actions={
                <>
                  {can("territory.update") && !t.archivedAt ? <LinkButton to={`/c/${cid}/territories/${t.id}/edit`}>Edytuj</LinkButton> : null}
                  {can("territory.archive") && !t.archivedAt ? (
                    <Button variant="danger" onClick={() => setConfirmArchive(true)} disabled={t.status === "ASSIGNED"}>
                      Archiwizuj
                    </Button>
                  ) : null}
                  {can("territory.archive") && t.archivedAt ? (
                    <Button variant="primary" busy={restore.isPending} onClick={() => restore.mutate()}>
                      Przywróć
                    </Button>
                  ) : null}
                </>
              }
            />
            <div className="grid-2">
              <section className="panel">
                <h2>Dane terenu</h2>
                <dl className="dl">
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge status={t.status} />
                    {isMine ? " (Twój teren)" : ""}
                  </dd>
                  <dt>Kategoria</dt>
                  <dd>{CATEGORY_LABELS[t.category]}</dd>
                  {t.current ? (
                    <>
                      <dt>Przydzielony</dt>
                      <dd>
                        {t.current.userName}, od {fmtDate(t.current.assignedAt)}
                      </dd>
                    </>
                  ) : null}
                  <dt>Ostatni zwrot</dt>
                  <dd>{t.lastReturn ? `${fmtDate(t.lastReturn.returnedAt)} – ${t.lastReturn.userName}` : "–"}</dd>
                  {t.description ? (
                    <>
                      <dt>Opis</dt>
                      <dd>{t.description}</dd>
                    </>
                  ) : null}
                  {t.todoNote ? (
                    <>
                      <dt>Do modyfikacji</dt>
                      <dd>{t.todoNote}</dd>
                    </>
                  ) : null}
                  {t.latitude != null ? (
                    <>
                      <dt>Współrzędne</dt>
                      <dd className="mono">
                        {t.latitude}, {t.longitude}
                      </dd>
                    </>
                  ) : null}
                  {publicUrl ? (
                    <>
                      <dt>Link publiczny</dt>
                      <dd>
                        <a href={publicUrl} target="_blank" rel="noreferrer">
                          otwórz
                        </a>{" "}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await copyToClipboard(publicUrl);
                            toast({ kind: "info", message: "Skopiowano link." });
                          }}
                        >
                          kopiuj
                        </Button>
                      </dd>
                    </>
                  ) : null}
                </dl>
              </section>
              <section className="panel">
                <h2>Mapa</h2>
                {t.mapUrl ? (
                  <iframe
                    className="map"
                    title={`Mapa terenu ${t.number}`}
                    src={t.mapUrl}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    sandbox="allow-scripts allow-same-origin allow-popups"
                  />
                ) : (
                  <p className="muted">Brak mapy.</p>
                )}
              </section>
            </div>
            {t.dnv ? <DnvPanel cid={cid} territoryId={t.id} entries={t.dnv} editable={can("dnv.write") && !t.archivedAt} /> : null}
            {t.history ? (
              <section className="panel">
                <h2>Historia przydziałów</h2>
                {t.history.length === 0 ? (
                  <p className="muted">Teren nie był jeszcze przydzielany.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table stack">
                      <thead>
                        <tr>
                          <th>Głosiciel</th>
                          <th>Przydzielony</th>
                          <th>Zwrócony</th>
                          <th>Źródło</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.history.map((h) => (
                          <tr key={h.id}>
                            <td data-label="Głosiciel">{h.userName}</td>
                            <td data-label="Przydzielony">{fmtDate(h.assignedAt)}</td>
                            <td data-label="Zwrócony">{h.returnedAt ? fmtDate(h.returnedAt) : <span className="badge info">w toku</span>}</td>
                            <td data-label="Źródło" className="small muted">
                              {h.source === "legacy" ? "stara aplikacja" : (h.assignedByName ?? "")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}
            {can("events.read") ? (
              <section className="panel">
                <h2>Zmiany terenu</h2>
                <EventList cid={cid} filter={{ territoryId: t.id }} />
              </section>
            ) : null}
            <ConfirmDialog
              open={confirmArchive}
              title={`Archiwizować teren ${t.number}?`}
              message="Teren zniknie z list, a jego numer będzie można użyć ponownie. Archiwizację można cofnąć w dzienniku."
              confirmLabel="Archiwizuj"
              danger
              busy={archive.isPending}
              error={archive.error}
              onClose={() => setConfirmArchive(false)}
              onConfirm={() => archive.mutate()}
            />
          </>
        );
      }}
    </QueryState>
  );
}

function DnvPanel({ cid, territoryId, entries, editable }: { cid: string; territoryId: string; entries: DnvEntryDto[]; editable: boolean }) {
  const qc = useQueryClient();
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [toRemove, setToRemove] = useState<DnvEntryDto | null>(null);
  const base = `/congregations/${cid}/territories/${territoryId}/dnv`;
  const add = useMutation({
    mutationFn: () => api.post(base, { address, note }),
    onSuccess: () => {
      setAddress("");
      setNote("");
      void qc.invalidateQueries();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`${base}/${id}`),
    onSuccess: () => {
      setToRemove(null);
      void qc.invalidateQueries();
    },
  });
  return (
    <section className="panel">
      <h2>Nie zachodzić</h2>
      {entries.length === 0 ? (
        <p className="muted">Brak adresów z prośbą o nieodwiedzanie.</p>
      ) : (
        <ol>
          {entries.map((e) => (
            <li key={e.id} style={{ marginBottom: 6 }}>
              <b>{e.address}</b>
              {e.note ? <span className="muted"> – {e.note}</span> : null}{" "}
              {editable ? (
                <Button size="sm" variant="ghost" onClick={() => setToRemove(e)}>
                  usuń
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {editable ? (
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Field label="Adres">{(p) => <input {...p} className="input" value={address} onChange={(e) => setAddress(e.target.value)} required />}</Field>
          <Field label="Notatka (opcjonalnie)">{(p) => <input {...p} className="input" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Button type="submit" variant="primary" busy={add.isPending} disabled={!address.trim()}>
            Dodaj adres
          </Button>
        </form>
      ) : null}
      <ErrorAlert error={add.error} />
      <ConfirmDialog
        open={Boolean(toRemove)}
        title="Usunąć adres?"
        message={toRemove?.address}
        confirmLabel="Usuń"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setToRemove(null)}
        onConfirm={() => remove.mutate(toRemove!.id)}
      />
    </section>
  );
}
