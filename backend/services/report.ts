// K10 statystyki, K11 podgląd publiczny, Z7 weryfikator spójności.
import { and, eq, isNull, sql } from "drizzle-orm";
import type { PublicTerritoryDto, StatisticsDto } from "../shared";
import type { Db } from "../config/db";
import { congregations, territories } from "../models/schema";
import type { ScopedContext } from "../utils/context";
import { notFound } from "../utils/errors";
import type { MapImage, MapImageStore } from "./mapImages";

export class ReportService {
  constructor(
    private readonly db: Db,
    private readonly longMonths: number,
    private readonly mapImages: MapImageStore,
  ) {}

  /**
   * F37 w zakresie zboru. Pomija administratorów (jak dawniej poziomy 30/40).
   * Dodano wariant czasowy „bez terenu od ponad N miesięcy” (decyzja 14).
   */
  async statistics(ctx: ScopedContext): Promise<StatisticsDto> {
    const res = await this.db.execute(sql`
      SELECT u.id, u.display_name,
        count(a.id) FILTER (WHERE a.status = 'OPEN')::int AS open_count,
        count(a.id) FILTER (WHERE a.status = 'RETURNED')::int AS returned_count,
        max(a.returned_at) FILTER (WHERE a.status = 'RETURNED') AS last_returned_at
      FROM users u
      LEFT JOIN assignments a ON a.user_id = u.id
      WHERE u.congregation_id = ${ctx.congregationId} AND u.archived_at IS NULL AND u.is_active
        AND u.role IN ('PUBLISHER', 'ASSISTANT')
      GROUP BY u.id, u.display_name
      ORDER BY u.display_name`);
    const rows = res.rows as {
      id: string;
      display_name: string;
      open_count: number;
      returned_count: number;
      last_returned_at: string | null;
    }[];
    const threshold = new Date();
    threshold.setMonth(threshold.getMonth() - this.longMonths);
    const now = rows.filter((r) => r.open_count === 0 && r.returned_count > 0);
    return {
      withoutTerritoryNow: now.map((r) => ({
        userId: r.id,
        userName: r.display_name,
        lastReturnedAt: r.last_returned_at ? new Date(r.last_returned_at).toISOString() : null,
      })),
      neverHadTerritory: rows
        .filter((r) => r.open_count === 0 && r.returned_count === 0)
        .map((r) => ({ userId: r.id, userName: r.display_name })),
      withoutTerritoryLong: now
        .filter((r) => r.last_returned_at && new Date(r.last_returned_at) < threshold)
        .map((r) => ({
          userId: r.id,
          userName: r.display_name,
          lastReturnedAt: new Date(r.last_returned_at!).toISOString(),
        })),
      longThresholdMonths: this.longMonths,
    };
  }

  private publicMapUrl(congregationName: string, number: string, token: string | null) {
    return token ? this.mapImages.url(congregationName, number, `/public/territories/${token}/map`) : null;
  }

  private async findByToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound("Teren");
    const [t] = await this.db
      .select({
        number: territories.number,
        localities: territories.localities,
        mapUrl: territories.mapUrl,
        congregationName: congregations.name,
      })
      .from(territories)
      .innerJoin(congregations, eq(congregations.id, territories.congregationId))
      .where(and(eq(territories.publicToken, token), isNull(territories.archivedAt), isNull(congregations.archivedAt)));
    if (!t) throw notFound("Teren");
    return t;
  }

  async publicByToken(token: string): Promise<PublicTerritoryDto> {
    const { congregationName: name, ...t } = await this.findByToken(token);
    return { ...t, mapImageUrl: await this.publicMapUrl(name, t.number, token) };
  }

  async publicMapImage(token: string): Promise<MapImage> {
    const t = await this.findByToken(token);
    const image = await this.mapImages.find(t.congregationName, t.number);
    if (!image) throw notFound("Mapa");
    return image;
  }

  /** Stary format /public/terrain/:zbór/:numer – zachowany dla wydrukowanych linków (decyzja 5). */
  async publicLegacy(congregationName: string, number: string): Promise<PublicTerritoryDto & { token: string | null }> {
    const [row] = await this.db
      .select({
        number: territories.number,
        localities: territories.localities,
        mapUrl: territories.mapUrl,
        token: territories.publicToken,
        congregationName: congregations.name,
      })
      .from(territories)
      .innerJoin(congregations, eq(congregations.id, territories.congregationId))
      .where(
        and(
          sql`${congregations.name} = ${congregationName}::citext`,
          isNull(congregations.archivedAt),
          eq(territories.number, number),
          isNull(territories.archivedAt),
        ),
      );
    if (!row) throw notFound("Teren");
    const { congregationName: name, ...t } = row;
    return { ...t, mapImageUrl: await this.publicMapUrl(name, t.number, t.token) };
  }
}

export interface VerificationIssue {
  assignmentId: string;
  problem: string;
  expected?: unknown;
  actual?: unknown;
}

/**
 * Z7: odtwarza stan przydziałów ze zdarzeń i porównuje z tabelą assignments.
 * Każda różnica oznacza błąd w logice zapisu (lub ręczną ingerencję w bazę).
 */
export async function verifyAssignments(db: Db, congregationId?: string): Promise<VerificationIssue[]> {
  const scope = congregationId ? sql`AND congregation_id = ${congregationId}` : sql``;
  const events = (
    await db.execute(sql`
      SELECT id, event_type, entity_type, entity_id, before, after, metadata, reverts_event_id
      FROM activity_events
      WHERE (entity_type = 'ASSIGNMENT' OR event_type = 'LEGACY_ENTITY_IMPORTED') ${scope}
      ORDER BY id`)
  ).rows as {
    event_type: string;
    entity_type: string;
    entity_id: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    metadata: Record<string, unknown>;
    reverts_event_id: number | null;
  }[];

  type State = { status: string; assignedAt: string | null; returnedAt: string | null };
  const state = new Map<string, State>();
  const set = (id: string, patch: Partial<State>) =>
    state.set(id, { ...(state.get(id) ?? { status: "?", assignedAt: null, returnedAt: null }), ...patch });

  for (const e of events) {
    const a = e.after ?? {};
    switch (e.event_type) {
      case "LEGACY_ENTITY_IMPORTED":
        if (e.entity_type === "ASSIGNMENT") {
          set(e.entity_id, {
            status: String(a.status),
            assignedAt: (a.assignedAt as string) ?? null,
            returnedAt: (a.returnedAt as string) ?? null,
          });
        }
        break;
      case "TERRITORY_ASSIGNED":
        set(e.entity_id, { status: "OPEN", assignedAt: a.assignedAt as string, returnedAt: null });
        break;
      case "TERRITORY_RETURNED":
        set(e.entity_id, { status: "RETURNED", returnedAt: a.returnedAt as string });
        break;
      case "TERRITORY_TRANSFERRED":
        if (e.reverts_event_id) {
          set(String(e.metadata.voidedAssignmentId), { status: "VOIDED" });
          set(String(e.metadata.reopenedAssignmentId), { status: "OPEN", returnedAt: null });
        } else {
          set(String(e.before?.assignmentId), { status: "RETURNED", returnedAt: a.at as string });
          set(e.entity_id, { status: "OPEN", assignedAt: a.at as string, returnedAt: null });
        }
        break;
      case "ASSIGNMENT_VOIDED":
        set(e.entity_id, { status: "VOIDED" });
        break;
      case "ASSIGNMENT_REOPENED":
        set(e.entity_id, { status: "OPEN", returnedAt: null });
        break;
      case "ASSIGNMENT_DATES_CORRECTED":
        set(e.entity_id, { assignedAt: a.assignedAt as string, returnedAt: (a.returnedAt as string) ?? null });
        break;
    }
  }

  const rows = (
    await db.execute(sql`SELECT id, status, assigned_at, returned_at FROM assignments WHERE true ${scope}`)
  ).rows as { id: string; status: string; assigned_at: Date; returned_at: Date | null }[];
  const issues: VerificationIssue[] = [];
  const ms = (v: unknown) => (v ? new Date(v as string).getTime() : null);
  for (const r of rows) {
    const s = state.get(r.id);
    if (!s) {
      issues.push({ assignmentId: r.id, problem: "Przydział bez zdarzeń w dzienniku" });
      continue;
    }
    if (s.status !== r.status) issues.push({ assignmentId: r.id, problem: "status", expected: s.status, actual: r.status });
    if (ms(s.assignedAt) !== ms(r.assigned_at)) {
      issues.push({ assignmentId: r.id, problem: "assigned_at", expected: s.assignedAt, actual: r.assigned_at });
    }
    if (r.status !== "VOIDED" && ms(s.returnedAt) !== ms(r.returned_at)) {
      issues.push({ assignmentId: r.id, problem: "returned_at", expected: s.returnedAt, actual: r.returned_at });
    }
    state.delete(r.id);
  }
  for (const id of state.keys()) issues.push({ assignmentId: id, problem: "Zdarzenie wskazuje nieistniejący przydział" });
  return issues;
}
