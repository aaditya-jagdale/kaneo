import { asc, inArray } from "drizzle-orm";
import type db from "../database";
import { taskTable } from "../database/schema";

export function lockLabelTasks(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  taskIds: string[],
) {
  return tx
    .select({ id: taskTable.id, projectId: taskTable.projectId })
    .from(taskTable)
    .where(inArray(taskTable.id, taskIds))
    .orderBy(asc(taskTable.id))
    .for("update");
}
