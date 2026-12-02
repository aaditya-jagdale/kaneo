import { and, sql } from "drizzle-orm";
import db from "../database";
import { taskTable } from "../database/schema";
import { jiraCommentVisible } from "../jira-sync/comment-visibility";
import { jiraTaskVisible } from "../jira-sync/task-visibility";

export async function jiraEventVisible(eventType: string, data: unknown) {
  if (!data || typeof data !== "object") return true;
  const fields = data as Record<string, unknown>;
  const taskIds = [
    fields.taskId,
    fields.sourceTaskId,
    fields.targetTaskId,
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  const commentId =
    eventType.startsWith("comment.") && typeof fields.id === "string"
      ? fields.id
      : null;
  if (!taskIds.length && !commentId) return true;

  const checks = [...new Set(taskIds)].map((taskId) =>
    jiraTaskVisible(
      sql`${taskId}`,
      sql`(select ${taskTable.projectId} from ${taskTable} where ${taskTable.id} = ${taskId})`,
    ),
  );
  if (commentId) checks.push(jiraCommentVisible(sql`${commentId}`));

  try {
    const result = await db.execute<{ allowed: boolean }>(
      sql`select ${and(...checks)} as allowed`,
    );
    return result.rows[0]?.allowed === true;
  } catch {
    console.error("Task event visibility could not be checked");
    return false;
  }
}
