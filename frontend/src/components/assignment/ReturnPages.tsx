// U6: zwrot terenu (od najdawniej przydzielonych, zaległe wyróżnione) i lista osób z zaległymi.
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { BorrowedTerritory, OverdueUser } from "@fm/shared";
import { api, qs } from "../../utils/api";
import { copyToClipboard } from "../../utils/browser";
import { useCommandWithUndo, useUsers } from "../../hooks/useApi";
import { useCid } from "../../hooks/useSession";
import {
  Button,
  Empty,
  Field,
  Modal,
  PageHeader,
  QueryState,
  StatusBadge,
  TerritoryNumber,
  downloadCsv,
  fmtDate,
  useToast,
} from "../common/ui";
import { useDebounced } from "../../hooks/useDebounced";

export function ReturnPage() {
  const cid = useCid();
  const [q, setQ] = useState("");
  const [number, setNumber] = useState("");
  const [transfer, setTransfer] = useState<BorrowedTerritory | null>(null);
  const dq = useDebounced(q);
  const dn = useDebounced(number);
  const list = useQuery({
    queryKey: ["borrowed", cid, dq, dn],
    queryFn: () => api.get<BorrowedTerritory[]>(`/congregations/${cid}/lists/borrowed${qs({ q: dq, number: dn })}`),
  });
  const ret = useCommandWithUndo(
    cid,
    (t: BorrowedTerritory) => api.command<{ eventId: number }>(`/congregations/${cid}/territories/${t.id}/return`),
    (t) => `Teren ${t.number} zwrócony (${t.current?.userName ?? ""})`,
  );

  return (
    <>
      <PageHeader
        title="Zwrot terenu"
        description="Od najdawniej przydzielonych. Czerwone karty to tereny zaległe."
        actions={
          <Link className="btn btn-secondary" to={`/c/${cid}/overdue`}>
            Osoby z zaległymi terenami
          </Link>
        }
      />
      <div className="filters">
        <Field label="Numer">{(p) => <input {...p} className="input" value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
        <Field label="Miejscowość / ulica">{(p) => <input {...p} className="input" value={q} onChange={(e) => setQ(e.target.value)} />}</Field>
      </div>
      <QueryState query={list}>
        {(items) =>
          items.length === 0 ? (
            <Empty>Brak przydzielonych terenów.</Empty>
          ) : (
            <div className="cards">
              {items.map((t, i) => (
                <article className={`card${t.overdue ? " overdue" : ""}`} key={t.id}>
                  <div className="card-head">
                    <TerritoryNumber number={t.number} category={t.category} />
                    <StatusBadge status={t.status} overdue={t.overdue} />
                  </div>
                  <div className="card-title">{t.localities.join(", ")}</div>
                  <div className="card-meta">
                    <span>
                      Przydzielony do: <b>{t.current?.userName}</b>
                    </span>
                    <span>
                      Od: <b>{fmtDate(t.current?.assignedAt)}</b> ({t.daysOut} dni)
                    </span>
                    <span>
                      Kolejność: <b>{i + 1} / {items.length}</b>
                    </span>
                  </div>
                  <div className="card-actions">
                    <Button variant="primary" busy={ret.isPending && ret.variables?.id === t.id} onClick={() => ret.mutate(t)}>
                      Zwróć
                    </Button>
                    <Button size="sm" onClick={() => setTransfer(t)}>
                      Przekaż innej osobie
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )
        }
      </QueryState>
      <TransferDialog cid={cid} territory={transfer} onClose={() => setTransfer(null)} />
    </>
  );
}

function TransferDialog({ cid, territory, onClose }: { cid: string; territory: BorrowedTerritory | null; onClose: () => void }) {
  const users = useUsers(cid);
  const [to, setTo] = useState("");
  const m = useCommandWithUndo(
    cid,
    (v: { id: string; toUserId: string }) =>
      api.command<{ eventId: number }>(`/congregations/${cid}/territories/${v.id}/transfer`, { toUserId: v.toUserId }),
    () => `Teren ${territory?.number} przekazany`,
  );
  return (
    <Modal
      open={Boolean(territory)}
      title={`Przekazanie terenu ${territory?.number ?? ""}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Anuluj</Button>
          <Button
            variant="primary"
            disabled={!to}
            busy={m.isPending}
            onClick={() => m.mutate({ id: territory!.id, toUserId: to }, { onSuccess: onClose })}
          >
            Przekaż
          </Button>
        </>
      }
    >
      <p>
        Teren zostanie zwrócony przez <b>{territory?.current?.userName}</b> i od razu przydzielony wybranej osobie.
      </p>
      <Field label="Nowy głosiciel">
        {(p) => (
          <select {...p} className="select" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">— wybierz —</option>
            {(users.data ?? [])
              .filter((u) => u.isActive && u.id !== territory?.current?.userId)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
          </select>
        )}
      </Field>
    </Modal>
  );
}

export function OverduePage() {
  const cid = useCid();
  const toast = useToast();
  const list = useQuery({ queryKey: ["overdue", cid], queryFn: () => api.get<OverdueUser[]>(`/congregations/${cid}/lists/overdue`) });
  const copyText = (items: OverdueUser[]) =>
    items.map((u, i) => `${i + 1};${u.userName};${u.phone ?? "---"};${u.territories.map((t) => t.number).join(", ")}`).join("\n");
  return (
    <QueryState query={list}>
      {(items) => (
        <>
          <PageHeader
            title="Osoby z zaległymi terenami"
            description={`Razem terenów: ${items.reduce((n, u) => n + u.territories.length, 0)}`}
            crumbs={[{ to: `/c/${cid}/return`, label: "Zwrot terenu" }]}
            actions={
              <>
                <Button
                  onClick={async () => {
                    await copyToClipboard(copyText(items));
                    toast({ kind: "info", message: "Skopiowano listę do schowka." });
                  }}
                >
                  Kopiuj listę
                </Button>
                <Button variant="primary" onClick={() => downloadCsv(`/congregations/${cid}/lists/overdue.csv`, "zalegle-tereny.csv")}>
                  Pobierz CSV
                </Button>
              </>
            }
          />
          {items.length === 0 ? (
            <Empty>Nikt nie ma zaległych terenów.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack">
                <thead>
                  <tr>
                    <th>Lp.</th>
                    <th>Głosiciel</th>
                    <th>Telefon</th>
                    <th>Tereny (dni)</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((u, i) => (
                    <tr key={u.userId}>
                      <td data-label="Lp.">{i + 1}</td>
                      <td data-label="Głosiciel">
                        <Link to={`/c/${cid}/users/${u.userId}`}>{u.userName}</Link>
                      </td>
                      <td data-label="Telefon">{u.phone ? <a href={`tel:${u.phone.replace(/\s/g, "")}`}>{u.phone}</a> : "–"}</td>
                      <td data-label="Tereny">{u.territories.map((t) => `${t.number} (${t.daysOut})`).join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </QueryState>
  );
}
