// Formularz głosiciela: rola z listy (tylko role ≤ własnej), grupa z listy, hasło tymczasowe po utworzeniu.
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ROLES, ROLE_LABELS, canGrantRole, userCreateSchema, type Role, type UserDetail } from "@fm/shared";
import { api, ApiError } from "../../utils/api";
import { useGroups } from "../../hooks/useApi";
import { useCid, useMe } from "../../hooks/useSession";
import { Button, ErrorAlert, Field, Modal, PageHeader, Spinner } from "../common/ui";

export function UserFormPage() {
  const cid = useCid();
  const { id } = useParams();
  const editing = Boolean(id);
  const me = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const groups = useGroups(cid);
  const [form, setForm] = useState({ displayName: "", login: "", role: "PUBLISHER" as Role, phone: "", groupId: "", notes: "", isActive: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<{ id: string; temporaryPassword: string } | null>(null);
  const existing = useQuery({
    queryKey: ["user", cid, id],
    queryFn: () => api.get<UserDetail>(`/congregations/${cid}/users/${id}`),
    enabled: editing,
  });
  useEffect(() => {
    const u = existing.data;
    if (u) setForm({ displayName: u.displayName, login: u.login, role: u.role, phone: u.phone ?? "", groupId: u.groupId ?? "", notes: u.notes ?? "", isActive: u.isActive });
  }, [existing.data]);

  const save = useMutation({
    mutationFn: async () => {
      const common = { displayName: form.displayName, role: form.role, phone: form.phone, groupId: form.groupId || null, notes: form.notes };
      if (editing) {
        await api.patch(`/congregations/${cid}/users/${id}`, { ...common, isActive: form.isActive, version: existing.data!.version });
        return null;
      }
      return api.post<{ id: string; temporaryPassword: string }>(`/congregations/${cid}/users`, { ...common, login: form.login });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries();
      if (res) setCreated(res);
      else navigate(`/c/${cid}/users/${id}`);
    },
    onError: (e) => e instanceof ApiError && setErrors(e.fieldErrors()),
  });

  if (editing && existing.isPending) return <Spinner />;
  const myRole = me.data?.user.role ?? "PUBLISHER";
  const roles = ROLES.filter((r) => r !== "SUPERADMIN" && canGrantRole(myRole, r));
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!editing) {
      const parsed = userCreateSchema.safeParse({
        displayName: form.displayName,
        login: form.login,
        role: form.role,
        phone: form.phone,
        groupId: form.groupId || null,
        notes: form.notes,
      });
      const errs: Record<string, string> = {};
      // Błąd bez ścieżki (np. nieoczekiwane pole) trafia pod „form”, żeby nie zginął po cichu.
      if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0] ?? "form")] ??= i.message;
      setErrors(errs);
      if (Object.keys(errs).length) return;
    }
    save.mutate();
  }

  return (
    <>
      <PageHeader title={editing ? `Edycja: ${existing.data?.displayName ?? ""}` : "Nowy głosiciel"} crumbs={[{ to: `/c/${cid}/users`, label: "Głosiciele" }]} />
      <form className="form panel" onSubmit={submit} noValidate>
        <ErrorAlert error={save.error} />
        {errors.form ? <div className="alert error" role="alert">{errors.form}</div> : null}
        <Field label="Imię i nazwisko" error={errors.displayName}>
          {(p) => <input {...p} className="input" value={form.displayName} onChange={set("displayName")} />}
        </Field>
        <div className="form-row">
          <Field label="Login" hint={editing ? "Loginu nie można zmienić" : "Litery, cyfry oraz . _ -"} error={errors.login}>
            {(p) => <input {...p} className="input" value={form.login} onChange={set("login")} disabled={editing} autoComplete="off" />}
          </Field>
          <Field label="Rola" error={errors.role}>
            {(p) => (
              <select {...p} className="select" value={form.role} onChange={set("role")} disabled={editing && existing.data?.id === me.data?.user.id}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="form-row">
          <Field label="Telefon" error={errors.phone}>
            {(p) => <input {...p} className="input" type="tel" value={form.phone} onChange={set("phone")} />}
          </Field>
          <Field label="Grupa">
            {(p) => (
              <select {...p} className="select" value={form.groupId} onChange={set("groupId")}>
                <option value="">— brak —</option>
                {(groups.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    Grupa {g.number}
                    {g.name ? ` – ${g.name}` : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Notatki" error={errors.notes}>
          {(p) => <textarea {...p} className="textarea" value={form.notes} onChange={set("notes")} />}
        </Field>
        {editing ? (
          <label className="checkbox">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Konto aktywne (nieaktywne nie może się zalogować)
          </label>
        ) : (
          <p className="small muted">Po zapisaniu zobaczysz hasło tymczasowe – przy pierwszym logowaniu trzeba je zmienić.</p>
        )}
        <div className="actions">
          <Button type="submit" variant="primary" busy={save.isPending}>
            Zapisz
          </Button>
          <Button onClick={() => navigate(-1)}>Anuluj</Button>
        </div>
      </form>
      <Modal
        open={Boolean(created)}
        title="Konto utworzone"
        onClose={() => navigate(`/c/${cid}/users/${created!.id}`)}
        footer={
          <Button variant="primary" onClick={() => navigate(`/c/${cid}/users/${created!.id}`)}>
            Gotowe
          </Button>
        }
      >
        <p>
          Login: <b>{form.login}</b>
        </p>
        <p>Hasło tymczasowe (przekaż osobiście, nie będzie wyświetlone ponownie):</p>
        <p className="mono" style={{ fontSize: "1.3rem" }}>
          {created?.temporaryPassword}
        </p>
      </Modal>
    </>
  );
}
