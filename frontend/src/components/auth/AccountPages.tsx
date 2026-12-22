import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { changePasswordSchema, ROLE_LABELS, type SessionDto } from "@fm/shared";
import { api, ApiError } from "../../utils/api";
import { useMe } from "../../hooks/useSession";
import { Button, ErrorAlert, Field, PageHeader, QueryState, fmtDateTime, useToast } from "../common/ui";

function PasswordForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmNewPassword: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: (body: typeof form) => api.post("/auth/password", body), onSuccess: onDone });

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = changePasswordSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
      return;
    }
    setErrors({});
    m.mutate(form, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors()) });
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <form className="form" onSubmit={submit} noValidate>
      <ErrorAlert error={m.error} />
      <Field label="Obecne hasło" error={errors.currentPassword}>
        {(p) => <input {...p} type="password" className="input" autoComplete="current-password" value={form.currentPassword} onChange={set("currentPassword")} />}
      </Field>
      <Field label="Nowe hasło" hint="Co najmniej 12 znaków. Może być zdaniem, np. „Zielony rower jedzie do lasu”." error={errors.newPassword}>
        {(p) => <input {...p} type="password" className="input" autoComplete="new-password" value={form.newPassword} onChange={set("newPassword")} />}
      </Field>
      <Field label="Powtórz nowe hasło" error={errors.confirmNewPassword}>
        {(p) => <input {...p} type="password" className="input" autoComplete="new-password" value={form.confirmNewPassword} onChange={set("confirmNewPassword")} />}
      </Field>
      <div>
        <Button type="submit" variant="primary" busy={m.isPending}>
          Zmień hasło
        </Button>
      </div>
    </form>
  );
}

/** Wymuszona zmiana hasła tymczasowego (po resecie lub utworzeniu konta). */
export function ChangePasswordPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return (
    <div className="public-page">
      <PageHeader title="Ustaw własne hasło" description="Zalogowano hasłem tymczasowym. Przed dalszą pracą ustaw własne hasło." />
      <div className="panel">
        <PasswordForm
          onDone={async () => {
            await qc.invalidateQueries({ queryKey: ["me"] });
            navigate("/", { replace: true });
          }}
        />
      </div>
    </div>
  );
}

export function AccountPage() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api.get<SessionDto[]>("/auth/sessions") });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
  const user = me.data?.user;
  return (
    <>
      <PageHeader title="Moje konto" />
      <div className="grid-2">
        <section className="panel">
          <h2>Dane</h2>
          <dl className="dl">
            <dt>Imię i nazwisko</dt>
            <dd>{user?.displayName}</dd>
            <dt>Login</dt>
            <dd>{user?.login}</dd>
            <dt>Rola</dt>
            <dd>{user ? ROLE_LABELS[user.role] : ""}</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>Zmiana hasła</h2>
          <PasswordForm onDone={() => toast({ kind: "info", message: "Hasło zmienione. Inne sesje zostały wylogowane." })} />
        </section>
      </div>
      <section className="panel">
        <h2>Aktywne sesje</h2>
        <QueryState query={sessions}>
          {(list) => (
            <div className="table-wrap">
              <table className="table stack">
                <thead>
                  <tr>
                    <th>Urządzenie</th>
                    <th>Adres IP</th>
                    <th>Ostatnia aktywność</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((s) => (
                    <tr key={s.id}>
                      <td data-label="Urządzenie">{s.userAgent?.slice(0, 80) ?? "–"}</td>
                      <td data-label="IP">{s.ip ?? "–"}</td>
                      <td data-label="Aktywność">{fmtDateTime(s.lastSeenAt)}</td>
                      <td>
                        {s.current ? (
                          <span className="badge success">Ta sesja</span>
                        ) : (
                          <Button size="sm" busy={revoke.isPending} onClick={() => revoke.mutate(s.id)}>
                            Wyloguj
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </section>
    </>
  );
}
