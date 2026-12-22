// Szkielet komendy (D.4): jedna transakcja = zmiana stanu + zdarzenie(a).
// recordEvent przyjmuje wyłącznie transakcję, więc zdarzenia nie da się zapisać poza nią.
import { randomUUID } from "node:crypto";
import type { EntityType, EventType } from "../shared";
import type { Db, Tx } from "../config/db";
import { activityEvents } from "../models/schema";
import type { RequestContext } from "./context";
import { AppError, isPgCode, mapDbError } from "./errors";

export interface EventInput {
  type: EventType;
  entityType: EntityType;
  entityId?: string | null;
  congregationId?: string | null;
  territoryId?: string | null;
  subjectUserId?: string | null;
  entityVersion?: number | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  revertsEventId?: number | null;
  metadata?: Record<string, unknown>;
}

export interface EventRecorder {
  correlationId: string;
  record(input: EventInput): Promise<number>;
}

export async function recordEvent(
  tx: Tx,
  ctx: RequestContext,
  correlationId: string,
  input: EventInput,
): Promise<number> {
  const metadata: Record<string, unknown> = {
    requestId: ctx.requestId,
    source: ctx.source,
    ...(ctx.ip ? { ip: ctx.ip } : {}),
    ...(ctx.userAgent ? { userAgent: ctx.userAgent.slice(0, 300) } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.metadata ?? {}),
  };
  const [row] = await tx
    .insert(activityEvents)
    .values({
      congregationId: input.congregationId ?? null,
      actorUserId: ctx.user?.id ?? null,
      actorDisplayName: ctx.user?.displayName ?? null,
      actorRole: ctx.user?.role ?? null,
      eventType: input.type,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      territoryId: input.territoryId ?? null,
      subjectUserId: input.subjectUserId ?? null,
      entityVersion: input.entityVersion ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      metadata,
      correlationId,
      revertsEventId: input.revertsEventId ?? null,
    })
    .returning({ id: activityEvents.id });
  return row!.id;
}

/**
 * Uruchamia komendę w transakcji READ COMMITTED. Błąd w dowolnym kroku = ROLLBACK
 * (nie ma ani zmiany, ani zdarzenia). Zakleszczenie → jedna automatyczna ponowna próba.
 */
export async function runCommand<T>(
  db: Db,
  ctx: RequestContext,
  fn: (tx: Tx, ev: EventRecorder) => Promise<T>,
  opts: { correlationId?: string } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const correlationId = opts.correlationId ?? randomUUID();
    try {
      return await db.transaction(async (tx) => {
        const ev: EventRecorder = {
          correlationId,
          record: (input) => recordEvent(tx, ctx, correlationId, input),
        };
        return fn(tx, ev);
      });
    } catch (err) {
      if (attempt === 1 && (isPgCode(err, "40P01") || isPgCode(err, "40001"))) continue;
      if (err instanceof AppError) throw err;
      throw mapDbError(err) ?? err;
    }
  }
}

/** Zwraca tylko te pola, które się zmieniły – do before/after zdarzenia. */
export function diff<T extends Record<string, unknown>>(
  before: T,
  patch: Partial<T>,
): { before: Partial<T>; after: Partial<T> } | null {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const next = patch[key];
    if (next === undefined) continue;
    if (!jsonEqual(before[key], next)) {
      b[key] = before[key];
      a[key] = next;
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}

export function jsonEqual(x: unknown, y: unknown): boolean {
  return JSON.stringify(normalize(x)) === JSON.stringify(normalize(y));
}

function normalize(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (v === undefined) return null;
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, normalize((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
