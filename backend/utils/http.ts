import type { Request, Response, NextFunction } from "express";
import type { ZodType } from "zod";
import type { ProblemDetails } from "../shared";
import { AppError, badRequest, mapDbError } from "./errors";
import type { Logger } from "pino";
import type { RequestContext, ScopedContext } from "./context";

export function validate<T>(schema: ZodType<T>, data: unknown): T {
  const res = schema.safeParse(data);
  if (!res.success) {
    throw badRequest("VALIDATION_FAILED", "Nieprawidłowe dane", {
      errors: res.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return res.data;
}

export function ctxOf(req: Request): RequestContext {
  return req.ctx;
}

export function scoped(req: Request): ScopedContext {
  const c = req.ctx as ScopedContext;
  if (!c.user || !c.congregationId) throw new AppError(500, "SCOPE_MISSING", "Brak kontekstu zboru");
  return c;
}

export function sendProblem(res: Response, err: AppError, requestId?: string) {
  const body: ProblemDetails = {
    type: `https://field-manager/problems/${err.code.toLowerCase()}`,
    title: err.message,
    status: err.status,
    code: err.code,
    requestId,
    ...err.extra,
  };
  res.status(err.status).type("application/problem+json").json(body);
}

export function errorHandler(logger: Logger) {
   
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = req.ctx?.requestId;
    let appErr = err instanceof AppError ? err : mapDbError(err);
    if (!appErr) {
      const e = err as { type?: string; status?: number };
      if (e?.type === "entity.too.large") appErr = new AppError(413, "PAYLOAD_TOO_LARGE", "Zbyt duże żądanie");
      else if (e?.type === "entity.parse.failed") appErr = badRequest("INVALID_JSON", "Nieprawidłowy JSON");
    }
    if (!appErr) {
      logger.error({ err, requestId }, "Unhandled error");
      appErr = new AppError(500, "INTERNAL", "Błąd serwera");
    } else if (appErr.status >= 500) {
      logger.error({ err, requestId }, appErr.message);
    }
    sendProblem(res, appErr, requestId);
  };
}
