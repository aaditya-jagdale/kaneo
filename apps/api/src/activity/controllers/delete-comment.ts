import { jiraCommentWritable } from "../../jira-sync/comment-visibility";
import { jiraTaskByIdVisible } from "../../jira-sync/task-visibility";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  activityTable,
  jiraCommentLinkTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";

async function deleteComment(userId: string, id: string) {
  const [existing] = await db
    .select({
      id: activityTable.id,
      content: activityTable.content,
      taskId: activityTable.taskId,
    })
    .from(activityTable)
    .where(
      and(
        eq(activityTable.id, id),
        eq(activityTable.userId, userId),
        eq(activityTable.type, "comment"),
        jiraCommentWritable(activityTable.id),
        jiraTaskByIdVisible(activityTable.taskId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new HTTPException(404, {
      message: "Comment not found or you are not the author",
    });
  }

  const deletedComment = await db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(activityTable)
      .where(
        and(
          eq(activityTable.id, id),
          eq(activityTable.userId, userId),
          eq(activityTable.type, "comment"),
          jiraCommentWritable(activityTable.id),
          jiraTaskByIdVisible(activityTable.taskId),
        ),
      )
      .returning();
    if (deleted)
      await tx
        .update(jiraCommentLinkTable)
        .set({
          tombstonedAt: new Date(),
          visibility: "hidden",
          verifiedAt: null,
        })
        .where(
          and(
            eq(jiraCommentLinkTable.commentId, id),
            eq(jiraCommentLinkTable.origin, "kaneo"),
          ),
        );
    return deleted;
  });

  if (!deletedComment) {
    throw new HTTPException(404, {
      message: "Comment not found or you are not the author",
    });
  }

  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, deletedComment.taskId))
    .limit(1);

  if (task) {
    await publishEvent("comment.deleted", {
      ...deletedComment,
      projectId: task.projectId,
      userId,
    });
  }

  deleteOrphanedAssets(existing.content, null, {
    taskId: existing.taskId,
  }).catch(() => {});

  return deletedComment;
}

export default deleteComment;
