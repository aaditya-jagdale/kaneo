import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema } from "../database";
import { publishEvent } from "../events";
import { readRetiredCommentCreate } from "./retired-comment-create";
import { settleLateJiraCreate } from "./record-late-create";
import { getJiraAccessToken } from "./access-token";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { jiraEntityId, readJiraComment } from "./read-jira-comment";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";
import { storeJiraComment } from "./store-jira-comment";

const receipt = z.object({
  issueId: jiraEntityId,
  commentId: jiraEntityId,
  repairId: z.string().min(1).max(64).optional(),
  event: z
    .enum(["comment_created", "comment_updated", "comment_deleted"])
    .optional(),
});
const link = schema.jiraIssueLinkTable;
const task = schema.taskTable;

export async function runJiraCommentRefresh(workerId: string) {
  const claim = await claimJiraJob(workerId, ["refresh_comment"]);
  if (!claim) return false;
  const parsed = receipt.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!parsed.success || !target) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "refresh_comment_invalid_scope",
    });
    return true;
  }
  const { issueId, commentId, event } = parsed.data;
  const { id, projectId, workspaceId, cloudId } = target;
  let retiredId: string | undefined;
  let parent: Awaited<ReturnType<typeof checkJiraIssueVisibility>> | undefined;
  let comment: Awaited<ReturnType<typeof readJiraComment>> | undefined;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      workspaceId,
    );
    parent = await checkJiraIssueVisibility({
      issueId,
      cloudId,
      boardId: target.jiraBoardId,
      accessToken,
    });
    if (parent.visible)
      comment = await readJiraComment({
        issueId,
        commentId,
        cloudId,
        accessToken,
      });
    if (comment?.state === "visible")
      retiredId = await readRetiredCommentCreate({
        cloudId,
        issueId,
        commentId,
        accessToken,
      });
  } catch {
    comment = undefined;
    // An unavailable response must hide any content cached for this comment.
  }

  if (retiredId) {
    await settleLateJiraCreate(claim, {
      originalId: retiredId,
      candidateId: commentId,
      kind: "comment",
    });
    return true;
  }
  const retry = !parent || (parent.visible && !comment);
  let invalidated: { taskId: string; parent: boolean } | undefined;
  const settled = await settleJiraJob(
    claim,
    retry && parsed.data.repairId && claim.attempts >= 5
      ? { state: "needs_review", lastErrorCode: "refresh_comment_unavailable" }
      : retry
        ? {
            state: "pending",
            runAt: new Date(Date.now() + 30_000),
            lastErrorCode: "refresh_comment_unavailable",
          }
        : { state: "done" },
    async (tx) => {
      const [issue] = await tx
        .select({ link })
        .from(link)
        .innerJoin(task, eq(task.id, link.taskId))
        .where(
          and(
            eq(link.projectSyncId, id),
            eq(link.jiraIssueId, issueId),
            eq(task.projectId, projectId),
            isNull(link.tombstonedAt),
          ),
        )
        .for("update", { of: task });
      if (!issue) return;
      const { taskId } = issue.link;
      if (!parent?.visible) {
        const visibility =
          parent?.reason === "restricted" ? "hidden" : "unknown";
        await tx
          .update(link)
          .set({ visibility, verifiedAt: null })
          .where(eq(link.id, issue.link.id));
        if (issue.link.visibility === "ok")
          invalidated = { taskId, parent: true };
        return;
      }
      const changed = await storeJiraComment(
        tx,
        {
          issueLinkId: issue.link.id,
          issueTaskId: taskId,
          jiraCommentId: commentId,
        },
        comment?.state === "visible" || comment?.state === "hidden"
          ? comment
          : {
              state:
                comment?.state === "missing" && event === "comment_deleted"
                  ? "deleted"
                  : "unknown",
            },
      );
      if (changed) invalidated = { taskId, parent: false };
    },
  );
  if (settled && invalidated && target.state === "active") {
    if (invalidated.parent)
      await publishEvent("jira.visibility_expired", {
        projectId,
        hiddenTaskIds: [invalidated.taskId],
      });
    else
      await publishEvent("comment.updated", {
        projectId,
        taskId: invalidated.taskId,
        origin: "jira",
      });
  }
  return true;
}
