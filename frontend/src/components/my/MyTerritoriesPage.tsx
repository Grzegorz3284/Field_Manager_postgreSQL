import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { AssignmentDto } from "@fm/shared";
import { api } from "../../utils/api";
import { useCid, useMe } from "../../hooks/useSession";
import { Empty, PageHeader, QueryState, TerritoryNumber, daysAgo, fmtDate } from "../common/ui";

/** F38: tereny zalogowanego głosiciela. */
export function MyTerritoriesPage() {
  const cid = useCid();
  const me = useMe();
  const q = useQuery({ queryKey: ["my", cid], queryFn: () => api.get<AssignmentDto[]>(`/congregations/${cid}/me/territories`) });
  return (
    <>
      <PageHeader title="Moje tereny" description={`Witaj, ${me.data?.user.displayName ?? ""}.`} />
      <QueryState query={q}>
        {(items) =>
          items.length === 0 ? (
            <Empty>Nie masz obecnie przydzielonych terenów.</Empty>
          ) : (
            <div className="cards">
              {items.map((a) => (
                <article className="card" key={a.id}>
                  <div className="card-head">
                    <TerritoryNumber number={a.territoryNumber} category={a.category} />
                    <span className="badge info">od {daysAgo(a.assignedAt)} dni</span>
                  </div>
                  <div className="card-title">{a.localities.join(", ")}</div>
                  <div className="card-meta">
                    <span>
                      Przydzielony: <b>{fmtDate(a.assignedAt)}</b>
                    </span>
                  </div>
                  <div className="card-actions">
                    <Link className="btn btn-secondary btn-sm" to={`/c/${cid}/territories/${a.territoryId}`}>
                      Szczegóły i mapa
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )
        }
      </QueryState>
    </>
  );
}
