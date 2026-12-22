// Klient HTTP: cookie sesji (same-origin), nagłówek CSRF, Idempotency-Key dla komend,
// błędy w formacie problem+json. Bez automatycznego ponawiania komend (S20).
import type { ProblemDetails } from "@fm/shared";
import { randomUuid } from "./browser";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: ProblemDetails,
  ) {
    super(problem.title);
  }
  get code() {
    return this.problem.code;
  }
  fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.problem.errors ?? []).map((e) => [e.path, e.message]));
  }
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function request<T>(method: Method, path: string, body?: unknown, idempotent = false): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "fetch", Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = body instanceof Blob ? body.type : "application/json";
  if (idempotent) headers["Idempotency-Key"] = randomUuid();
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, {
      type: "network",
      title: "Brak połączenia z serwerem – sprawdź internet i spróbuj ponownie",
      status: 0,
      code: "NETWORK",
    });
  }
  if (res.status === 204) return undefined as T;
  const isJson = (res.headers.get("content-type") ?? "").includes("json");
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    const problem: ProblemDetails =
      isJson && data && typeof data === "object"
        ? (data as ProblemDetails)
        : { type: "unknown", title: "Błąd serwera", status: res.status, code: "UNKNOWN" };
    throw new ApiError(res.status, problem);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  command: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}, true),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  /** Wysyła plik jako treść żądania. */
  upload: <T>(path: string, file: Blob) => request<T>("POST", path, file),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}
