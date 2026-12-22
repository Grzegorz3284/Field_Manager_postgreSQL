import { sql } from "drizzle-orm";
import type { AssignmentDto } from "../shared";
import type { DbOrTx } from "../config/db";

export async function assignmentHistory(
  db: DbOrTx,
  congregationId: string,
  f: { territoryId?: string; userId?: string; status?: "OPEN" | "RETURNED" },
): Promise<AssignmentDto[]> {
  const conds = [sql`a.congregation_id = ${congregationId}`, sql`a.status <> 'VOIDED'`];
  if (f.territoryId) conds.push(sql`a.territory_id = ${f.territoryId}`);
  if (f.userId) conds.push(sql`a.user_id = ${f.userId}`);
  if (f.status) conds.push(sql`a.status = ${f.status}`);
  const res = await db.execute(sql`
    SELECT a.*, t.number AS territory_number, t.category, t.localities,
           u.display_name AS user_name, ab.display_name AS assigned_by_name, rb.display_name AS returned_by_name
    FROM assignments a
    JOIN territories t ON t.id = a.territory_id
    JOIN users u ON u.id = a.user_id
    LEFT JOIN users ab ON ab.id = a.assigned_by
    LEFT JOIN users rb ON rb.id = a.returned_by
    WHERE ${sql.join(conds, sql` AND `)}
    ORDER BY a.assigned_at DESC`);
  return res.rows.map(mapAssignmentRow);
}

export function mapAssignmentRow(r: Record<string, unknown>): AssignmentDto {
  return {
    id: r.id as string,
    territoryId: r.territory_id as string,
    territoryNumber: r.territory_number as string,
    category: r.category as AssignmentDto["category"],
    localities: r.localities as string[],
    userId: r.user_id as string,
    userName: r.user_name as string,
    status: r.status as AssignmentDto["status"],
    assignedAt: new Date(r.assigned_at as string).toISOString(),
    returnedAt: r.returned_at ? new Date(r.returned_at as string).toISOString() : null,
    assignedByName: (r.assigned_by_name as string) ?? null,
    returnedByName: (r.returned_by_name as string) ?? null,
    source: r.source as AssignmentDto["source"],
  };
}
