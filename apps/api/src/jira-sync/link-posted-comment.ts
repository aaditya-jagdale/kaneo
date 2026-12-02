import { and, eq } from "drizzle-orm";
import type db from "../database";
import {
  activityTable as activity,
  jiraCommentLinkTable as commentLink,
} from "../database/schema";
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function linkPostedJiraComment(
  tx: Transaction,
  input: {
    taskId: string;
    commentId: string;
    issueLinkId: string;
    jiraCommentId: string;
  },
) {
  const { taskId, commentId, issueLinkId, jiraCommentId } = input;
  const [current] = await tx
    .select({ id: activity.id })
    .from(activity)
    .where(and(eq(activity.id, commentId), eq(activity.taskId, taskId)))
    .for("update", { of: activity });
  await tx.insert(commentLink).values({
    issueLinkId,
    commentId,
    jiraCommentId,
    origin: "kaneo",
    visibility: current ? "ok" : "hidden",
    verifiedAt: current ? new Date() : null,
    tombstonedAt: current ? null : new Date(),
  });
}
