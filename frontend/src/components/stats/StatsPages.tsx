// U11: statystyki (F37) i tereny wymagające modyfikacji (F33).
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { StatisticsDto, TerritoryListItem } from "@fm/shared";
import { api, qs } from "../../utils/api";
import { useCid } from "../../hooks/useSession";
import { Button, Empty, PageHeader, QueryState, TerritoryNumber, fmtDate, saveText, toCsv } from "../common/ui";

export function StatisticsPage() {
  const cid = useCid();
  const q = useQuery({ queryKey: ["stats", cid], queryFn: () => api.get<StatisticsDto>(`/congregations/${cid}/statistics`) });
  return (
    <QueryState query={q}>
      {(s) => (
        <>
          <PageHeader
            title="Statystyki"
            description="Głosiciele i pomocnicy (bez administratorów), tylko konta aktywne."
            actions={
              <Button
                onClick={() =>
                  saveText(
                    toCsv([
                      ["Lista", "Głosiciel", "Ostatni zwrot"],
                      ...s.withoutTerritoryNow.map((u) => ["Bez terenu teraz", u.userName, fmtDate(u.lastReturnedAt)]),
                      ...s.withoutTerritoryLong.map((u) => [`Bez terenu > ${s.longThresholdMonths} mies.`, u.userName, fmtDate(u.lastReturnedAt)]),
                      ...s.neverHadTerritory.map((u) => ["Nigdy nie miał terenu", u.userName, ""]),
                    ]),
                    "statystyki.csv",
                  )
                }
              >
                Eksport CSV
              </Button>
            }
          />
          <div className="grid-2">
            <StatList cid={cid} title={`Nie mają teraz terenu (${s.withoutTerritoryNow.length})`} rows={s.withoutTerritoryNow.map((u) => ({ ...u, extra: `zwrot ${fmtDate(u.lastReturnedAt)}` }))} />
            <StatList
              cid={cid}
              title={`Bez terenu od ponad ${s.longThresholdMonths} miesięcy (${s.withoutTerritoryLong.length})`}
              rows={s.withoutTerritoryLong.map((u) => ({ ...u, extra: `zwrot ${fmtDate(u.lastReturnedAt)}` }))}
            />
            <StatList cid={cid} title={`Nigdy nie mieli terenu (${s.neverHadTerritory.length})`} rows={s.neverHadTerritory} />
          </div>
        </>
      )}
    </QueryState>
  );
}

function StatList({ cid, title, rows }: { cid: string; title: string; rows: { userId: string; userName: string; extra?: string }[] }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">Brak.</p>
      ) : (
        <ol>
          {rows.map((r) => (
            <li key={r.userId}>
              <Link to={`/c/${cid}/users/${r.userId}`}>{r.userName}</Link>
              {r.extra ? <span className="muted small"> – {r.extra}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function TodoPage() {
  const cid = useCid();
  const [includeAssigned, setIncludeAssigned] = useState(false);
  const q = useQuery({
    queryKey: ["todo", cid, includeAssigned],
    queryFn: () => api.get<TerritoryListItem[]>(`/congregations/${cid}/lists/todo${qs({ includeAssigned })}`),
  });
  return (
    <>
      <PageHeader title="Tereny wymagające modyfikacji" crumbs={[{ to: `/c/${cid}/territories`, label: "Tereny" }]} />
      <label className="checkbox" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={includeAssigned} onChange={(e) => setIncludeAssigned(e.target.checked)} />
        Pokaż także tereny przydzielone (domyślnie tylko dostępne, jak dotychczas)
      </label>
      <QueryState query={q}>
        {(items) =>
          items.length === 0 ? (
            <Empty>Brak terenów z notatką „do modyfikacji”.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack">
                <thead>
                  <tr>
                    <th>Teren</th>
                    <th>Do zrobienia</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((t) => (
                    <tr key={t.id}>
                      <td data-label="Teren">
                        <Link to={`/c/${cid}/territories/${t.id}`} style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                          <TerritoryNumber number={t.number} category={t.category} small /> {t.localities.join(", ")}
                        </Link>
                      </td>
                      <td data-label="Do zrobienia">{t.todoNote}</td>
                      <td data-label="Status">{t.current ? `u ${t.current.userName}` : "dostępny"}</td>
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
