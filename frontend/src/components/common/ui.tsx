// Wspólne komponenty UI (U1): przyciski, pola, nagłówki, karty, odznaki, modale, toasty.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import {
  CATEGORY_LABELS,
  TERRITORY_STATUS_LABELS,
  type TerritoryCategory,
  type TerritoryStatus,
} from "@fm/shared";
import { ApiError } from "../../utils/api";

// ---------- Formatowanie ----------
export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("pl-PL", { year: "numeric", month: "2-digit", day: "2-digit" }) : "–";
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" }) : "–";
export const daysAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

// ---------- Przyciski ----------
type Variant = "primary" | "secondary" | "danger" | "ghost";
export function Button({
  variant = "secondary",
  size,
  busy,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm"; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={`btn btn-${variant}${size ? " btn-sm" : ""} ${rest.className ?? ""}`}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? "Proszę czekać…" : children}
    </button>
  );
}

export function LinkButton({ to, variant = "secondary", size, children }: { to: string; variant?: Variant; size?: "sm"; children: ReactNode }) {
  return (
    <Link to={to} className={`btn btn-${variant}${size ? " btn-sm" : ""}`}>
      {children}
    </Link>
  );
}

// ---------- Pola formularza ----------
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })}
      {error ? (
        <span className="error" id={`${id}-err`}>
          {error}
        </span>
      ) : hint ? (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

// ---------- Nagłówek strony ----------
export function PageHeader({
  title,
  docTitle,
  description,
  crumbs,
  actions,
}: {
  title: ReactNode;
  /** Tytuł karty przeglądarki, gdy `title` nie jest zwykłym tekstem. */
  docTitle?: string;
  description?: ReactNode;
  crumbs?: { to: string; label: string }[];
  actions?: ReactNode;
}) {
  const plain = docTitle ?? (typeof title === "string" ? title : null);
  useEffect(() => {
    if (plain) document.title = `${plain} · Menadżer Terenów`;
  }, [plain]);
  return (
    <div className="page-header">
      <div>
        {crumbs?.length ? (
          <nav className="crumbs" aria-label="Okruszki">
            {crumbs.map((c, i) => (
              <span key={c.to}>
                {i > 0 && " / "}
                <Link to={c.to}>{c.label}</Link>
              </span>
            ))}
          </nav>
        ) : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}

// ---------- Stany ----------
export const Spinner = ({ label = "Wczytywanie…" }: { label?: string }) => (
  <div className="spinner" role="status">
    {label}
  </div>
);
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export function ErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.message : "Wystąpił nieoczekiwany błąd";
  const blocking = error instanceof ApiError ? error.problem.blockingEvents : undefined;
  return (
    <div className="alert error" role="alert">
      {msg}
      {blocking?.length ? (
        <div className="small">
          Blokujące zdarzenia: {blocking.map((b) => `#${b.id} (${b.type}, ${fmtDateTime(b.occurredAt)})`).join(", ")}
        </div>
      ) : null}
    </div>
  );
}

/** Wynik zapytania: spinner, błąd albo treść. */
export function QueryState<T>({
  query,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T | undefined };
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Spinner />;
  if (query.error) return <ErrorAlert error={query.error} />;
  return <>{children(query.data as T)}</>;
}

// ---------- Domenowe ----------
export function TerritoryNumber({ number, category, small }: { number: string; category: TerritoryCategory; small?: boolean }) {
  return (
    <span className={`tnum ${category}${small ? " sm" : ""}`} title={CATEGORY_LABELS[category]}>
      {number}
    </span>
  );
}

export function StatusBadge({ status, overdue }: { status: TerritoryStatus; overdue?: boolean }) {
  if (overdue) return <span className="badge danger">Zaległy</span>;
  const cls = status === "AVAILABLE" ? "success" : status === "ASSIGNED" ? "info" : "";
  return <span className={`badge ${cls}`}>{TERRITORY_STATUS_LABELS[status]}</span>;
}

// ---------- Modal (natywny <dialog> – fokus i Escape obsługuje przeglądarka) ----------
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="modal" onClose={onClose} aria-labelledby="modal-title">
      <div className="modal-body">
        <h2 id="modal-title">{title}</h2>
        {children}
      </div>
      {footer ? <div className="modal-footer">{footer}</div> : null}
    </dialog>
  );
}

/** Potwierdzenie akcji niszczącej lub cofnięcia, opcjonalnie z polem „powód”. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Potwierdź",
  danger,
  askReason,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  askReason?: boolean;
  busy?: boolean;
  error?: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Anuluj</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            busy={busy}
            disabled={askReason && reason.trim().length < 3}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div>{message}</div>
      {askReason ? (
        <Field label="Powód" hint="Zapisany w dzienniku zdarzeń (min. 3 znaki)">
          {(p) => <textarea {...p} className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      ) : null}
      <ErrorAlert error={error} />
    </Modal>
  );
}

// ---------- Toasty ----------
interface Toast {
  id: number;
  message: string;
  kind: "info" | "error";
  action?: { label: string; run: () => void };
}
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((xs) => [...xs, { ...t, id }]);
    // Sukces znika sam (z „Cofnij” – dłużej); błąd zostaje do zamknięcia.
    if (t.kind === "info") setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), t.action ? 10_000 : 4_000);
  }, []);
  const close = (id: number) => setToasts((xs) => xs.filter((x) => x.id !== id));
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`} role={t.kind === "error" ? "alert" : "status"}>
            <span className="grow">{t.message}</span>
            {t.action ? (
              <button
                onClick={() => {
                  t.action!.run();
                  close(t.id);
                }}
              >
                {t.action.label}
              </button>
            ) : null}
            <button aria-label="Zamknij" onClick={() => close(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Pobiera CSV z API (cookie sesji) i zapisuje jako plik. */
export async function downloadCsv(path: string, filename: string) {
  const res = await fetch(`/api/v1${path}`, { credentials: "same-origin", headers: { "X-Requested-With": "fetch" } });
  if (!res.ok) throw new Error("Nie udało się pobrać pliku");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Eksport tabeli po stronie klienta (U11). */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t]/.test(s)) s = "'" + s;
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
}
export function saveText(text: string, filename: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
