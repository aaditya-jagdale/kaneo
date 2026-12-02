import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type db from "../database";
import {
  activityTable as activity,
  jiraCommentLinkTable as link,
} from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type CommentObservation =
  | { state: "visible"; content: string; author: string; createdAt: Date }
  | { state: "hidden" | "unknown" | "deleted" };

export async function storeJiraComment(
  tx: Transaction,
  input: { issueLinkId: string; issueTaskId: string; jiraCommentId: string },
  observation: CommentObservation,
) {
  const { issueLinkId, issueTaskId, jiraCommentId } = input;
  const key = and(
    eq(link.issueLinkId, issueLinkId),
    eq(link.jiraCommentId, jiraCommentId),
  );
  const [current] = await tx.select().from(link).where(key).for("update");
  if (current?.tombstonedAt || current?.origin === "kaneo") return false;

  if (observation.state !== "visible") {
    const deleted = observation.state === "deleted";
    const visibility =
      deleted || observation.state === "hidden" ? "hidden" : "unknown";
    if (current) {
      await tx
        .update(link)
        .set({
          visibility,
          verifiedAt: null,
          tombstonedAt: deleted ? new Date() : null,
        })
        .where(key);
    } else if (deleted) {
      await tx.insert(link).values({
        issueLinkId,
        jiraCommentId,
        commentId: randomUUID(),
        origin: "jira",
        visibility,
        tombstonedAt: new Date(),
      });
    }
    return current?.visibility === "ok";
  }

  const verifiedAt = new Date();
  if (current) {
    await tx
      .update(activity)
      .set({
        content: observation.content,
        externalUserName: observation.author,
      })
      .where(
        and(
          eq(activity.id, current.commentId),
          eq(activity.taskId, issueTaskId),
        ),
      );
    await tx.update(link).set({ visibility: "ok", verifiedAt }).where(key);
  } else {
    const [created] = await tx
      .insert(activity)
      .values({
        taskId: issueTaskId,
        type: "comment",
        content: observation.content,
        externalUserName: observation.author,
        externalSource: "jira",
        createdAt: observation.createdAt,
      })
      .returning({ id: activity.id });
    if (!created) throw new Error("Could not store Jira comment");
    await tx.insert(link).values({
      issueLinkId,
      jiraCommentId,
      commentId: created.id,
      origin: "jira",
      visibility: "ok",
      verifiedAt,
    });
  }
  return true;
}
