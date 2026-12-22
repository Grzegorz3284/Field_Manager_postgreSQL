// U12: zbory (superadmin) i ustawienia zboru (admin).
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CongregationDto } from "@fm/shared";
import { api, ApiError, qs } from "../../utils/api";
import { useCan, useCid } from "../../hooks/useSession";
import { Button, ConfirmDialog, Empty, ErrorAlert, Field, PageHeader, QueryState, Spinner, useToast } from "../common/ui";

export function CongregationsPage() {
  const qc = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [form, setForm] = useState({ name: "", overdueAfterDays: "120" });
  const list = useQuery({
    queryKey: ["congregations", archived],
    queryFn: () => api.get<CongregationDto[]>(`/congregations${qs({ archived })}`),
  });
  const create = useMutation({
    mutationFn: () => api.post("/congregations", { name: form.name, overdueAfterDays: Number(form.overdueAfterDays) }),
    onSuccess: () => {
      setForm({ name: "", overdueAfterDays: "120" });
      void qc.invalidateQueries({ queryKey: ["congregations"] });
    },
  });
  const restore = useMutation({
    mutationFn: (id: string) => api.post(`/congregations/${id}/restore`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["congregations"] }),
  });
  return (
    <>
      <PageHeader title="Zbory" description="Wybierz zbór, aby pracować na jego danych. Każde wejście jest zapisywane w dzienniku." />
      <label className="checkbox" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        Pokaż zarchiwizowane
      </label>
      <QueryState query={list}>
        {(items) =>
          items.length === 0 ? (
            <Empty>Brak zborów.</Empty>
          ) : (
            <div className="cards">
              {items.map((c) => (
                <article className="card" key={c.id}>
                  <div className="card-title">{c.name}</div>
                  <div className="card-meta">
                    <span>
                      Próg zaległości: <b>{c.overdueAfterDays} dni</b>
                    </span>
                  </div>
                  <div className="card-actions">
                    {c.archivedAt ? (
                      <Button size="sm" busy={restore.isPending} onClick={() => restore.mutate(c.id)}>
                        Przywróć
                      </Button>
                    ) : (
                      <Link className="btn btn-primary btn-sm" to={`/c/${c.id}`}>
                        Pracuj w tym zborze
                      </Link>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )
        }
      </QueryState>
      <section className="panel" style={{ marginTop: 16 }}>
        <h2>Nowy zbór</h2>
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Nazwa">{(p) => <input {...p} className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label="Próg zaległości (dni)">
            {(p) => <input {...p} type="number" min={1} className="input" value={form.overdueAfterDays} onChange={(e) => setForm({ ...form, overdueAfterDays: e.target.value })} />}
          </Field>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={form.name.trim().length < 2}>
            Utwórz
          </Button>
        </form>
        <ErrorAlert error={create.error} />
      </section>
    </>
  );
}

export function SettingsPage() {
  const cid = useCid();
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({ queryKey: ["congregation", cid], queryFn: () => api.get<CongregationDto>(`/congregations/${cid}`) });
  const [form, setForm] = useState({ name: "", overdueAfterDays: "", maxReadyPreview: "", nearbyRadiusKm: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    const c = q.data;
    if (c)
      setForm({
        name: c.name,
        overdueAfterDays: String(c.overdueAfterDays),
        maxReadyPreview: c.maxReadyPreview ? String(c.maxReadyPreview) : "",
        nearbyRadiusKm: String(c.nearbyRadiusKm),
      });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/congregations/${cid}`, {
        version: q.data!.version,
        ...(can("congregation.manage") ? { name: form.name } : {}),
        overdueAfterDays: Number(form.overdueAfterDays),
        maxReadyPreview: form.maxReadyPreview ? Number(form.maxReadyPreview) : null,
        nearbyRadiusKm: Number(form.nearbyRadiusKm),
      }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast({ kind: "info", message: "Zapisano ustawienia zboru." });
    },
    onError: (e) => e instanceof ApiError && setErrors(e.fieldErrors()),
  });
  const archive = useMutation({ mutationFn: () => api.post(`/congregations/${cid}/archive`), onSuccess: () => (window.location.href = "/congregations") });
  if (q.isPending) return <Spinner />;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <>
      <PageHeader title="Ustawienia zboru" />
      <form
        className="form panel"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <ErrorAlert error={save.error ?? q.error} />
        <Field label="Nazwa" hint={can("congregation.manage") ? undefined : "Zmienia superadministrator"} error={errors.name}>
          {(p) => <input {...p} className="input" value={form.name} onChange={set("name")} disabled={!can("congregation.manage")} />}
        </Field>
        <Field label="Próg zaległości (dni)" hint="Po tylu dniach od przydziału teren jest oznaczany jako zaległy" error={errors.overdueAfterDays}>
          {(p) => <input {...p} type="number" min={1} className="input" value={form.overdueAfterDays} onChange={set("overdueAfterDays")} />}
        </Field>
        <Field label="Limit terenów na ekranie przydziału" hint="Puste = bez limitu" error={errors.maxReadyPreview}>
          {(p) => <input {...p} type="number" min={1} className="input" value={form.maxReadyPreview} onChange={set("maxReadyPreview")} />}
        </Field>
        <Field label="Promień „blisko” od terenu bazowego (km)" hint="Wioski są pokazywane bez względu na odległość" error={errors.nearbyRadiusKm}>
          {(p) => <input {...p} type="number" min={0.1} step={0.1} className="input" value={form.nearbyRadiusKm} onChange={set("nearbyRadiusKm")} />}
        </Field>
        <div className="actions">
          <Button type="submit" variant="primary" busy={save.isPending}>
            Zapisz
          </Button>
          {can("congregation.manage") ? (
            <Button variant="danger" onClick={() => setConfirm(true)}>
              Archiwizuj zbór
            </Button>
          ) : null}
        </div>
      </form>
      <ConfirmDialog
        open={confirm}
        title="Archiwizować zbór?"
        message="Możliwe tylko dla zboru bez aktywnych użytkowników i terenów."
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => setConfirm(false)}
        onConfirm={() => archive.mutate()}
      />
    </>
  );
}
