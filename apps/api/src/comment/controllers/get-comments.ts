import { jiraCommentVisible } from "../../jira-sync/comment-visibility";
import { jiraTaskVisible } from "../../jira-sync/task-visibility";
import { and, asc, eq, isNotNull, or } from "drizzle-orm";
import db from "../../database";
import { activityTable, taskTable, userTable } from "../../database/schema";

async function getComments(taskId: string) {
  const comments = await db
    .select({
      id: activityTable.id,
      taskId: activityTable.taskId,
      userId: userTable.id,
      content: activityTable.content,
      createdAt: activityTable.createdAt,
      updatedAt: activityTable.updatedAt,
      userName: userTable.name,
      userImage: userTable.image,
      externalUserName: activityTable.externalUserName,
    })
    .from(activityTable)
    .innerJoin(taskTable, eq(activityTable.taskId, taskTable.id))
    .leftJoin(userTable, eq(activityTable.userId, userTable.id))
    .where(
      and(
        eq(activityTable.taskId, taskId),
        eq(activityTable.type, "comment"),
        jiraTaskVisible(taskTable.id, taskTable.projectId),
        jiraCommentVisible(activityTable.id),
        or(isNotNull(userTable.id), eq(activityTable.externalSource, "jira")),
        isNotNull(activityTable.content),
      ),
    )
    .orderBy(asc(activityTable.createdAt));

  return comments.map((c) => ({
    id: c.id,
    taskId: c.taskId,
    userId: c.userId,
    content: c.content as string,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    user: {
      name: c.userName ?? c.externalUserName ?? "Jira",
      image: c.userImage,
    },
  }));
}

export default getComments;
