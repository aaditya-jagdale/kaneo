import { eq, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  assetTable,
  taskRelationTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { tombstoneDeletedJiraTasks } from "../../jira-sync/tombstone-deleted-tasks";
import { queueStorageCleanup } from "../../storage/cleanup-queue";
import getTask from "./get-task";

async function deleteTask(taskId: string, currentUserId: string) {
  const task = await getTask(taskId);

  const relations = await db
    .select()
    .from(taskRelationTable)
    .where(
      or(
        eq(taskRelationTable.sourceTaskId, taskId),
        eq(taskRelationTable.targetTaskId, taskId),
      ),
    )
    .execute();

  const { deletedTask, tombstoned } = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: taskTable.id, projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .for("update");
    if (!locked) throw new HTTPException(404, { message: "Task not found" });
    if (locked.projectId !== task.projectId)
      throw new HTTPException(409, {
        message: "Task changed projects; retry the operation",
      });
    const assets = await tx
      .select({ objectKey: assetTable.objectKey })
      .from(assetTable)
      .where(eq(assetTable.taskId, taskId));
    await queueStorageCleanup(
      tx,
      assets.map((asset) => asset.objectKey),
    );
    const tombstoned = await tombstoneDeletedJiraTasks(tx, [taskId]);
    const [deletedTask] = await tx
      .delete(taskTable)
      .where(eq(taskTable.id, taskId))
      .returning();
    return { deletedTask, tombstoned: tombstoned.has(taskId) };
  });

  if (!deletedTask) {
    throw new HTTPException(404, {
      message: "Task not found",
    });
  }

  if (tombstoned)
    await publishEvent("jira.visibility_expired", {
      projectId: task.projectId,
      hiddenTaskIds: [taskId],
    });
  await publishEvent("task.deleted", {
    taskId: task.id,
    projectId: task.projectId,
    userId: currentUserId,
    title: task.title,
  });

  for (const relation of relations) {
    await publishEvent("task-relation.deleted", {
      projectId: task.projectId,
      userId: currentUserId,
      taskId: taskId,
      sourceTaskId: relation.sourceTaskId,
      targetTaskId: relation.targetTaskId,
    });
  }

  return task;
}

export default deleteTask;
