// Z3: Idempotency-Key dla komend. Powtórzone żądanie z tym samym kluczem zwraca
// zapisaną odpowiedź zamiast wykonywać operację drugi raz (naprawia S20).
import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../config/db";
import { idempotencyKeys } from "../models/schema";
import { AppError, badRequest, conflict, unauthorized } from "../utils/errors";

export function idempotent(db: Db): RequestHandler {
  return async (req, res, next) => {
    const user = req.ctx.user;
    if (!user) throw unauthorized();
    const key = req.get("idempotency-key");
    if (!key || key.length < 8 || key.length > 128) {
      throw badRequest("IDEMPOTENCY_KEY_REQUIRED", "Wymagany nagłówek Idempotency-Key");
    }
    const requestHash = createHash("sha256")
      .update(`${req.method} ${req.originalUrl}\n${JSON.stringify(req.body ?? {})}`)
      .digest("hex");

    const inserted = await db
      .insert(idempotencyKeys)
      .values({ userId: user.id, key, requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (inserted.length === 0) {
      const [existing] = await db
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, key)));
      if (!existing) throw conflict("IDEMPOTENCY_RACE", "Spróbuj ponownie");
      if (existing.requestHash !== requestHash) {
        throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "Klucz idempotencji użyty dla innego żądania");
      }
      if (existing.responseStatus == null) {
        throw conflict("REQUEST_IN_PROGRESS", "To żądanie jest właśnie przetwarzane");
      }
      res.setHeader("Idempotent-Replayed", "true");
      res.status(existing.responseStatus).json(existing.responseBody);
      return;
    }

    // Zapamiętujemy wynik; po błędzie klucz jest zwalniany, żeby można było ponowić.
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const status = res.statusCode;
      const save =
        status < 400
          ? db
              .update(idempotencyKeys)
              .set({ responseStatus: status, responseBody: body ?? null })
              .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, key)))
          : db
              .delete(idempotencyKeys)
              .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, key)));
      save.then(
        () => origJson(body),
        () => origJson(body),
      );
      return res;
    };
    next();
  };
}

export async function purgeIdempotencyKeys(db: Db) {
  await db.execute(sql`DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'`);
}
