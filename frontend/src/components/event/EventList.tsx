// Oś czasu / tabela zdarzeń z cofaniem (U10) – używana w dzienniku, na stronie terenu i głosiciela.
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { REVERT_WINDOW_HOURS, can, type EventDto } from "@fm/shared";
import { api, qs } from "../../utils/api";
import { useRevert } from "../../hooks/useApi";
import { useMe } from "../../hooks/useSession";
import { Button, ConfirmDialog, Empty, ErrorAlert, Spinner, fmtDateTime } from "../common/ui";

const FIELD_LABELS: Record<string, string> = {
  status: "status",
  number: "numer",
  category: "kategoria",
  localities: "miejscowości",
  description: "opis",
  todoNote: "do modyfikacji",
  mapUrl: "mapa",
  mapFile: "plik mapy",
  latitude: "szer.",
  longitude: "dł.",
  displayName: "imię i nazwisko",
  role: "rola",
  phone: "telefon",
  groupId: "grupa",
  isActive: "aktywne",
  archivedAt: "archiwizacja",
  address: "adres",
  note: "notatka",
  assignedAt: "przydzielono",
  returnedAt: "zwrócono",
  userName: "głosiciel",
  overdueAfterDays: "próg zaległości (dni)",
  maxReadyPreview: "limit podglądu",
  nearbyRadiusKm: "promień (km)",
  name: "nazwa",
};

function fmtValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fmtDateTime(v);
  if (typeof v === "boolean") return v ? "tak" : "nie";
  return String(v);
}

export function describeChange(e: EventDto): string {
  const keys = Object.keys(e.after ?? e.before ?? {}).filter((k) => !/Id$|^territoryNumber$|^at$/.test(k) || k === "groupId");
  if (!keys.length) return "";
  return keys
    .slice(0, 6)
    .map((k) => {
      const label = FIELD_LABELS[k] ?? k;
      if (e.before && k in e.before) return `${label}: ${fmtValue(e.before[k])} → ${fmtValue(e.after?.[k])}`;
      return `${label}: ${fmtValue(e.after?.[k])}`;
    })
    .join(" · ");
}

export function EventList({ cid, filter }: { cid: string; filter: Record<string, string | undefined> }) {
  const me = useMe();
  const [target, setTarget] = useState<EventDto | null>(null);
  const revert = useRevert(cid);
  const q = useInfiniteQuery({
    queryKey: ["events", cid, filter],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.get<EventDto[]>(`/congregations/${cid}/events${qs({ ...filter, beforeId: pageParam, limit: 50 })}`),
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });

  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorAlert error={q.error} />;
  const events = q.data.pages.flat();
  if (!events.length) return <Empty>Brak wpisów w dzienniku.</Empty>;

  const role = me.data?.user.role;
  const canRevert = (e: EventDto) => {
    if (!e.reversible || e.revertedByEventId) return false;
    const age = (Date.now() - new Date(e.occurredAt).getTime()) / 3_600_000;
    if (can(role, "events.revertAny")) return age <= REVERT_WINDOW_HOURS.any;
    return can(role, "events.revertOwn") && e.actor?.id === me.data?.user.id && age <= REVERT_WINDOW_HOURS.own;
  };

  return (
    <>
      <div className="table-wrap">
        <table className="table stack">
          <thead>
            <tr>
              <th>Kiedy</th>
              <th>Co</th>
              <th>Szczegóły</th>
              <th>Kto</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className={e.revertedByEventId ? "muted" : undefined}>
                <td data-label="Kiedy" className="small">
                  {fmtDateTime(e.occurredAt)}
                  <div className="muted mono">#{e.id}</div>
                </td>
                <td data-label="Co">
                  {e.label}
                  {e.revertsEventId ? <div className="badge warning">cofa #{e.revertsEventId}</div> : null}
                  {e.revertedByEventId ? <div className="badge">cofnięte (#{e.revertedByEventId})</div> : null}
                  {e.security ? <div className="badge info">bezpieczeństwo</div> : null}
                </td>
                <td data-label="Szczegóły" className="small">
                  {describeChange(e)}
                  {e.reason ? <div className="muted">Powód: {e.reason}</div> : null}
                </td>
                <td data-label="Kto" className="small">
                  {e.actor?.name ?? (e.source === "migration" ? "migracja" : "system")}
                </td>
                <td>
                  {canRevert(e) ? (
                    <Button size="sm" onClick={() => setTarget(e)}>
                      Cofnij
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {q.hasNextPage ? (
        <p>
          <Button busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            Pokaż starsze
          </Button>
        </p>
      ) : null}
      <ConfirmDialog
        open={Boolean(target)}
        title={`Cofnąć: ${target?.label ?? ""}?`}
        message={
          <p>
            Cofnięcie zapisze nowe zdarzenie w dzienniku, a historia zostanie zachowana.
            {target ? <span className="muted small"> {describeChange(target)}</span> : null}
          </p>
        }
        confirmLabel="Cofnij operację"
        askReason
        busy={revert.isPending}
        error={revert.error}
        onClose={() => {
          setTarget(null);
          revert.reset();
        }}
        onConfirm={(reason) => revert.mutate({ eventId: target!.id, reason }, { onSuccess: () => setTarget(null) })}
      />
    </>
  );
}
