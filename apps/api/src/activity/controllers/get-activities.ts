import { jiraCommentVisible } from "../../jira-sync/comment-visibility";
import { jiraTaskVisible } from "../../jira-sync/task-visibility";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import db from "../../database";
import { activityTable, taskTable } from "../../database/schema";
import { redactInaccessibleMoves } from "../redact-inaccessible-moves";

async function getActivitiesFromTaskId(
  taskId: string,
  viewerId: string,
  limit?: number,
) {
  const query = db
    .select(getTableColumns(activityTable))
    .from(activityTable)
    .innerJoin(taskTable, eq(activityTable.taskId, taskTable.id))
    .where(
      and(
        eq(activityTable.taskId, taskId),
        jiraTaskVisible(taskTable.id, taskTable.projectId),
        jiraCommentVisible(activityTable.id),
      ),
    )
    .orderBy(desc(activityTable.createdAt), desc(activityTable.id));
  const activities = await (limit === undefined ? query : query.limit(limit));

  activities.forEach((x) => {
    if (x.content && x.type !== "comment") {
      x.content = x.content.replace(/\n+/g, "\n");
    }
  });

  return redactInaccessibleMoves(viewerId, activities);
}

export default getActivitiesFromTaskId;
