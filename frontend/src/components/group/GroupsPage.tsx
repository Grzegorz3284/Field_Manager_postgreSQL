// U9: grupy służby i import z arkusza z podglądem zmian przed zapisem.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { GroupsImportResult } from "@fm/shared";
import { api } from "../../utils/api";
import { useGroups } from "../../hooks/useApi";
import { useCan, useCid } from "../../hooks/useSession";
import { Button, ConfirmDialog, Empty, ErrorAlert, Field, PageHeader, QueryState, useToast } from "../common/ui";

export function GroupsPage() {
  const cid = useCid();
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const groups = useGroups(cid);
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [rawText, setRawText] = useState("");
  const [preview, setPreview] = useState<GroupsImportResult | null>(null);
  const [toArchive, setToArchive] = useState<string | null>(null);
  const base = `/congregations/${cid}/groups`;

  const create = useMutation({
    mutationFn: () => api.post(base, { number: Number(number), name }),
    onSuccess: () => {
      setNumber("");
      setName("");
      void qc.invalidateQueries({ queryKey: ["groups", cid] });
    },
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.post(`${base}/${id}/archive`),
    onSuccess: () => {
      setToArchive(null);
      void qc.invalidateQueries({ queryKey: ["groups", cid] });
    },
  });
  const doPreview = useMutation({
    mutationFn: () => api.post<GroupsImportResult>(`${base}/import/preview`, { rawText }),
    onSuccess: setPreview,
  });
  const apply = useMutation({
    mutationFn: () => api.command<GroupsImportResult>(`${base}/import`, { rawText }),
    onSuccess: (r) => {
      setPreview(null);
      setRawText("");
      void qc.invalidateQueries();
      toast({ kind: "info", message: `Zaktualizowano grupy: ${r.changes.length} zmian. Import można cofnąć w dzienniku.` });
    },
  });

  return (
    <>
      <PageHeader title="Grupy służby" />
      <QueryState query={groups}>
        {(list) =>
          list.length === 0 ? (
            <Empty>Brak grup.</Empty>
          ) : (
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Numer</th>
                    <th>Nazwa</th>
                    <th>Członkowie</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((g) => (
                    <tr key={g.id}>
                      <td>{g.number}</td>
                      <td>{g.name ?? "–"}</td>
                      <td>{g.memberCount}</td>
                      <td>
                        {can("group.manage") && g.memberCount === 0 ? (
                          <Button size="sm" variant="ghost" onClick={() => setToArchive(g.id)}>
                            Archiwizuj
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

      {can("group.manage") ? (
        <section className="panel">
          <h2>Nowa grupa</h2>
          <form
            className="filters"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Numer">{(p) => <input {...p} className="input" type="number" min={1} value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
            <Field label="Nazwa (opcjonalnie)">{(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Button type="submit" variant="primary" disabled={!number} busy={create.isPending}>
              Dodaj
            </Button>
          </form>
          <ErrorAlert error={create.error} />
        </section>
      ) : null}

      {can("group.import") ? (
        <section className="panel">
          <h2>Import z arkusza</h2>
          <p className="small muted">
            Wklej kolumny z arkusza (Excel, Google Sheets). Każda kolumna to kolejna grupa (1, 2, 3…), w komórkach „Nazwisko Imię”.
            Osoby, których nie ma w arkuszu, zostaną bez grupy. Najpierw zobaczysz podgląd zmian.
          </p>
          <Field label="Dane z arkusza">
            {(p) => <textarea {...p} className="textarea" rows={8} value={rawText} onChange={(e) => setRawText(e.target.value)} />}
          </Field>
          <div className="actions" style={{ marginTop: 12 }}>
            <Button variant="primary" disabled={!rawText.trim()} busy={doPreview.isPending} onClick={() => doPreview.mutate()}>
              Pokaż podgląd zmian
            </Button>
          </div>
          <ErrorAlert error={doPreview.error ?? apply.error} />
          {preview ? (
            <div style={{ marginTop: 16 }}>
              {preview.warnings.length ? (
                <div className="alert warning">
                  {preview.warnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </div>
              ) : null}
              {preview.changes.length === 0 ? (
                <p>Brak zmian do zapisania.</p>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Głosiciel</th>
                          <th>Było</th>
                          <th>Będzie</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.changes.map((c) => (
                          <tr key={c.userId}>
                            <td>{c.userName}</td>
                            <td>{c.fromGroup ?? "–"}</td>
                            <td>
                              <b>{c.toGroup ?? "–"}</b>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="actions" style={{ marginTop: 12 }}>
                    <Button variant="primary" busy={apply.isPending} onClick={() => apply.mutate()}>
                      Zapisz {preview.changes.length} zmian
                    </Button>
                    <Button onClick={() => setPreview(null)}>Anuluj</Button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </section>
      ) : null}
      <ConfirmDialog
        open={Boolean(toArchive)}
        title="Archiwizować grupę?"
        message="Grupa bez członków zniknie z listy. Można to cofnąć w dzienniku."
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => setToArchive(null)}
        onConfirm={() => archive.mutate(toArchive!)}
      />
    </>
  );
}
