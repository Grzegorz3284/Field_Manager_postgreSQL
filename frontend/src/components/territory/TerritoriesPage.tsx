import { useState } from "react";
import { Link } from "react-router";
import { useTerritories } from "../../hooks/useApi";
import { useCan, useCid } from "../../hooks/useSession";
import { Empty, Field, LinkButton, PageHeader, QueryState, StatusBadge, TerritoryNumber, fmtDate } from "../common/ui";
import { useDebounced } from "../../hooks/useDebounced";

/** F23: lista terenów z wyszukiwaniem po numerze i nazwie. */
export function TerritoriesPage() {
  const cid = useCid();
  const can = useCan();
  const [q, setQ] = useState("");
  const [number, setNumber] = useState("");
  const [status, setStatus] = useState("");
  const list = useTerritories(cid, { q: useDebounced(q), number: useDebounced(number), status: status || undefined });
  return (
    <>
      <PageHeader
        title="Tereny"
        actions={
          <>
            <LinkButton to={`/c/${cid}/todo`}>Wymagające modyfikacji</LinkButton>
            {can("territory.create") ? (
              <LinkButton to={`/c/${cid}/territories/new`} variant="primary">
                Dodaj teren
              </LinkButton>
            ) : null}
          </>
        }
      />
      <div className="filters">
        <Field label="Numer">{(p) => <input {...p} className="input" value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
        <Field label="Miejscowość / ulica">{(p) => <input {...p} className="input" value={q} onChange={(e) => setQ(e.target.value)} />}</Field>
        <Field label="Status">
          {(p) => (
            <select {...p} className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Wszystkie aktywne</option>
              <option value="AVAILABLE">Dostępne</option>
              <option value="ASSIGNED">Przydzielone</option>
              <option value="ARCHIVED">Zarchiwizowane</option>
            </select>
          )}
        </Field>
      </div>
      <QueryState query={list}>
        {(items) =>
          items.length === 0 ? (
            <Empty>Nie znaleziono terenów.</Empty>
          ) : (
            <div className="cards">
              {items.map((t) => (
                <Link key={t.id} to={`/c/${cid}/territories/${t.id}`} className="card" style={{ textDecoration: "none", color: "inherit" }}>
                  <div className="card-head">
                    <TerritoryNumber number={t.number} category={t.category} />
                    <StatusBadge status={t.status} />
                  </div>
                  <div className="card-title">{t.localities.join(", ")}</div>
                  <div className="card-meta">
                    {t.current ? (
                      <span>
                        Przydzielony: <b>{t.current.userName}</b> od {fmtDate(t.current.assignedAt)}
                      </span>
                    ) : (
                      <span>
                        Zwrócony: <b>{t.lastReturn ? `${fmtDate(t.lastReturn.returnedAt)} (${t.lastReturn.userName})` : "–"}</b>
                      </span>
                    )}
                    {t.description ? <span>Opis: {t.description}</span> : null}
                    {t.todoNote ? <span className="badge warning">Do modyfikacji</span> : null}
                  </div>
                </Link>
              ))}
            </div>
          )
        }
      </QueryState>
    </>
  );
}
