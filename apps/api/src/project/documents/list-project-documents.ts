import { and, desc, eq, inArray, or } from "drizzle-orm";
import db from "../../database";
import { assetTable, taskTable } from "../../database/schema";
import { jiraCommentVisible } from "../../jira-sync/comment-visibility";
import { jiraTaskVisible } from "../../jira-sync/task-visibility";

export async function listProjectDocuments(projectId: string, page: number) {
  const rows = await db
    .select({
      id: assetTable.id,
      filename: assetTable.filename,
      mimeType: assetTable.mimeType,
      size: assetTable.size,
      createdAt: assetTable.createdAt,
      taskId: taskTable.id,
      taskTitle: taskTable.title,
    })
    .from(assetTable)
    .leftJoin(
      taskTable,
      and(
        eq(assetTable.taskId, taskTable.id),
        eq(taskTable.projectId, projectId),
      ),
    )
    .where(
      and(
        eq(assetTable.projectId, projectId),
        or(
          eq(assetTable.surface, "document"),
          and(
            eq(taskTable.projectId, projectId),
            inArray(assetTable.surface, ["description", "comment"]),
            jiraTaskVisible(taskTable.id, taskTable.projectId),
            jiraCommentVisible(assetTable.activityId),
          ),
        ),
      ),
    )
    .orderBy(desc(assetTable.createdAt), desc(assetTable.id))
    .limit(101)
    .offset((page - 1) * 100);
  return {
    documents: rows.slice(0, 100),
    nextPage: rows.length > 100 ? page + 1 : null,
  };
}
