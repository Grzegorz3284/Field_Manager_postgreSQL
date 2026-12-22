// U5: przydział terenu – wybór głosiciela, karty dostępnych terenów, filtry, teren bazowy.
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CATEGORY_LABELS, TERRITORY_CATEGORIES, type AvailableTerritory, type TerritoryCategory } from "@fm/shared";
import { api, qs } from "../../utils/api";
import { useCommandWithUndo, useTerritories, useUsers } from "../../hooks/useApi";
import { useCid } from "../../hooks/useSession";
import { Button, Empty, Field, PageHeader, QueryState, TerritoryNumber, fmtDate } from "../common/ui";
import { useDebounced } from "../../hooks/useDebounced";

export function AssignPage() {
  const cid = useCid();
  const [params, setParams] = useSearchParams();
  const userId = params.get("user") ?? "";
  const baseId = params.get("base") ?? "";
  const [userFilter, setUserFilter] = useState("");
  const [q, setQ] = useState("");
  const [number, setNumber] = useState("");
  const [cats, setCats] = useState<TerritoryCategory[]>([...TERRITORY_CATEGORIES]);
  const dq = useDebounced(q);
  const dn = useDebounced(number);

  const users = useUsers(cid);
  const all = useTerritories(cid);
  const selected = users.data?.find((u) => u.id === userId);
  const available = useQuery({
    queryKey: ["available", cid, dq, dn, cats, baseId],
    queryFn: () =>
      api.get<AvailableTerritory[]>(
        `/congregations/${cid}/lists/available${qs({ q: dq, number: dn, categories: cats.join(","), base: baseId })}`,
      ),
    enabled: Boolean(userId),
  });

  const assign = useCommandWithUndo(
    cid,
    (t: AvailableTerritory) =>
      api.command<{ eventId: number; assignmentId: string }>(`/congregations/${cid}/territories/${t.id}/assign`, { userId }),
    (t) => `Teren ${t.number} przydzielony: ${selected?.displayName ?? ""}`,
  );

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const toggleCat = (c: TerritoryCategory) =>
    setCats((xs) => (xs.includes(c) ? xs.filter((x) => x !== c) : [...xs, c]));

  return (
    <>
      <PageHeader
        title="Przydział terenu"
        description="Wybierz głosiciela, potem teren. Lista zaczyna się od terenów zwróconych najdawniej."
        actions={
          <Link className="btn btn-secondary" to={`/c/${cid}/return`}>
            Zwrot terenu
          </Link>
        }
      />
      <section className="panel">
        <div className="filters">
          <Field label="Głosiciel">
            {(p) => (
              <select {...p} className="select" value={userId} onChange={(e) => setParam("user", e.target.value)}>
                <option value="">— wybierz —</option>
                {(users.data ?? [])
                  .filter((u) => u.isActive && u.displayName.toLowerCase().includes(userFilter.toLowerCase()))
                  .sort((a, b) => a.displayName.localeCompare(b.displayName, "pl"))
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({u.openAssignments} ter.)
                    </option>
                  ))}
              </select>
            )}
          </Field>
          <Field label="Szukaj głosiciela">
            {(p) => <input {...p} className="input" value={userFilter} onChange={(e) => setUserFilter(e.target.value)} />}
          </Field>
          <Field label="Teren bazowy (odległość)" hint="Pokazuje tereny w promieniu ustawionym dla zboru; wioski bez limitu.">
            {(p) => (
              <select {...p} className="select" value={baseId} onChange={(e) => setParam("base", e.target.value)}>
                <option value="">— brak —</option>
                {(all.data ?? [])
                  .filter((t) => t.latitude != null)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.number} – {t.localities.join(", ")}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        </div>
        {selected ? (
          <p className="small">
            Wybrano: <b>{selected.displayName}</b> · teraz ma {selected.openAssignments} teren(y) ·{" "}
            <Link to={`/c/${cid}/users/${selected.id}`}>szczegóły</Link>
          </p>
        ) : null}
      </section>

      {!userId ? (
        <Empty>Najpierw wybierz głosiciela.</Empty>
      ) : (
        <>
          <div className="filters">
            <Field label="Numer">
              {(p) => <input {...p} className="input" value={number} onChange={(e) => setNumber(e.target.value)} />}
            </Field>
            <Field label="Miejscowość / ulica">
              {(p) => <input {...p} className="input" value={q} onChange={(e) => setQ(e.target.value)} />}
            </Field>
            <fieldset className="checkbox" style={{ border: 0, padding: 0, gap: 16 }}>
              <legend className="sr-only">Kategorie</legend>
              {TERRITORY_CATEGORIES.map((c) => (
                <label key={c} className="checkbox">
                  <input type="checkbox" checked={cats.includes(c)} onChange={() => toggleCat(c)} />
                  {CATEGORY_LABELS[c]}
                </label>
              ))}
            </fieldset>
          </div>
          <QueryState query={available}>
            {(items) =>
              items.length === 0 ? (
                <Empty>Brak dostępnych terenów dla wybranych filtrów.</Empty>
              ) : (
                <div className="cards">
                  {items.map((t) => (
                    <article className="card" key={t.id}>
                      <div className="card-head">
                        <TerritoryNumber number={t.number} category={t.category} />
                        {t.distanceKm != null ? <span className="badge">{t.distanceKm.toFixed(2)} km</span> : null}
                      </div>
                      <div className="card-title">{t.localities.join(", ")}</div>
                      <div className="card-meta">
                        <span>
                          Ostatnio opracował: <b>{t.lastReturn?.userName ?? "–"}</b>
                        </span>
                        <span>
                          Zwrócony: <b>{fmtDate(t.lastReturn?.returnedAt)}</b>
                        </span>
                        {t.description ? (
                          <span>Opis: {t.description}</span>
                        ) : (
                          <span>
                            Kolejność: <b>{t.order} / {t.orderTotal}</b>
                          </span>
                        )}
                      </div>
                      <div className="card-actions">
                        <Button variant="primary" busy={assign.isPending && assign.variables?.id === t.id} onClick={() => assign.mutate(t)}>
                          Przydziel
                        </Button>
                        <Link className="btn btn-ghost btn-sm" to={`/c/${cid}/territories/${t.id}`}>
                          Szczegóły
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              )
            }
          </QueryState>
        </>
      )}
    </>
  );
}
