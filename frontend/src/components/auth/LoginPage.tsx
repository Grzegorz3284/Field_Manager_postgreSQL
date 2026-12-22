import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import type { MeResponse } from "@fm/shared";
import { api } from "../../utils/api";
import { useMe } from "../../hooks/useSession";
import { Button, ErrorAlert, Field } from "../common/ui";
import logo from "../../img/logo.svg";

export function LoginPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const loc = useLocation();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (me.data) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<MeResponse>("/auth/login", { login, password });
      qc.setQueryData(["me"], res);
      const from = (loc.state as { from?: string } | null)?.from;
      navigate(res.user.mustChangePassword ? "/password" : (from ?? "/"), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <header>
          <img src={logo} alt="" />
          <div>
            <div className="muted small">Witaj w</div>
            <h1>Menadżerze Terenów</h1>
          </div>
        </header>
        <ErrorAlert error={error} />
        <Field label="Login">
          {(p) => (
            <input {...p} className="input" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required />
          )}
        </Field>
        <Field label="Hasło">
          {(p) => (
            <input
              {...p}
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          )}
        </Field>
        <Button type="submit" variant="primary" busy={busy}>
          Zaloguj
        </Button>
        <p className="muted small">Nie pamiętasz hasła? Poproś administratora zboru o reset.</p>
      </form>
    </div>
  );
}
