import { and, eq } from "drizzle-orm";
import type db from "../database";
import { columnTable } from "../database/schema";
import { nextTaskPosition } from "../task/controllers/next-task-position";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// The caller holds the project lock before locking the task.
export async function mappedJiraStatusChange(
  tx: Transaction,
  projectId: string,
  columnId: string | undefined,
  current: { status: string; columnId: string | null },
) {
  if (!columnId) return;
  const [column] = await tx
    .select({ slug: columnTable.slug })
    .from(columnTable)
    .where(
      and(eq(columnTable.id, columnId), eq(columnTable.projectId, projectId)),
    );
  if (
    !column ||
    (current.columnId === columnId && current.status === column.slug)
  )
    return;
  return {
    status: column.slug,
    columnId,
    position:
      current.columnId === columnId
        ? undefined
        : await nextTaskPosition(tx, projectId, column.slug, columnId),
  };
}
