import { randomUUID } from "node:crypto";
import { and, eq, isNull, notExists } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { resolveFileSecret } from "../utils/file-secret";
import { getJiraAccessToken } from "./access-token";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCommentRecovery } from "./enqueue-comment-recovery";
import { linkPostedJiraComment } from "./link-posted-comment";
import { markdownToJiraAdf } from "./markdown-to-adf";
import {
  jiraCommentMarker,
  jiraPostedCommentMatches,
  postJiraComment,
} from "./post-jira-comment";
import { readJiraBoardScope } from "./read-board-scope";
import { jiraEntityId } from "./read-jira-comment";
import { readJiraRefreshTarget } from "./refresh-target";
import { beginJiraWrite, settleJiraJob } from "./settle-job";

const payload = z.object({
  taskId: z.string().min(1).max(64),
  commentId: z.string().min(1).max(64),
  issueId: jiraEntityId,
});
const activity = schema.activityTable;
const task = schema.taskTable;
const link = schema.jiraIssueLinkTable;
const commentLink = schema.jiraCommentLinkTable;
const pairing = schema.jiraProjectSyncTable;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function runJiraCommentPush(workerId: string) {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) return false;
  const claim = await claimJiraJob(workerId, ["push_comment"]);
  if (!claim) return false;
  const intent = payload.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!intent.success || target?.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "push_comment_invalid_scope",
    });
    return true;
  }
  const { taskId, commentId, issueId } = intent.data;
  const { id, cloudId, projectId, connectedAccountId } = target;
  const scope = { cloudId, issueId, pairingId: id };
  const local = (source: typeof db | Transaction) =>
    source
      .select({ issueLinkId: link.id, content: activity.content })
      .from(activity)
      .innerJoin(task, eq(task.id, activity.taskId))
      .innerJoin(link, eq(link.taskId, task.id))
      .where(
        and(
          eq(activity.id, commentId),
          eq(activity.taskId, taskId),
          eq(activity.type, "comment"),
          isNull(activity.externalSource),
          eq(task.projectId, projectId),
          eq(link.projectSyncId, id),
          eq(link.jiraIssueId, issueId),
          isNull(link.tombstonedAt),
          notExists(
            source
              .select({ id: commentLink.id })
              .from(commentLink)
              .where(
                and(
                  eq(commentLink.issueLinkId, link.id),
                  eq(commentLink.commentId, commentId),
                ),
              ),
          ),
        ),
      );
  const [before] = await local(db);
  if (!before?.content) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let body: ReturnType<typeof markdownToJiraAdf>;
  try {
    body = markdownToJiraAdf(before.content);
  } catch {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "push_comment_body_unsupported",
    });
    return true;
  }
  if (!body?.content.length) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let accessToken: string;
  let parent: Awaited<ReturnType<typeof checkJiraIssueVisibility>>;
  try {
    accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const board = await readJiraBoardScope(target, accessToken);
    if (target.approvedScopeHash !== board.hash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
    parent = await checkJiraIssueVisibility({
      cloudId,
      issueId,
      boardId: target.jiraBoardId,
      accessToken,
    });
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const paused = await settleJiraJob(
        claim,
        {
          state: "needs_review",
          lastErrorCode: "push_comment_scope_unverified",
        },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused", visibilityGate: "quarantined" })
            .where(eq(pairing.id, id));
        },
      );
      if (paused) await publishEvent("jira.project_quarantined", { projectId });
    } else {
      await settleJiraJob(claim, {
        state: "pending",
        lastErrorCode: "push_comment_unavailable",
        runAt: new Date(Date.now() + 30_000),
      });
    }
    return true;
  }
  if (!parent.visible) {
    const visibility = parent.reason === "restricted" ? "hidden" : "unknown";
    const hidden = await settleJiraJob(
      claim,
      {
        state: "needs_review",
        lastErrorCode: "push_comment_access_unverified",
      },
      async (tx) => {
        await tx
          .update(link)
          .set({ visibility, verifiedAt: null })
          .where(eq(link.id, before.issueLinkId));
      },
    );
    if (hidden)
      await publishEvent("jira.visibility_expired", {
        projectId,
        hiddenTaskIds: [taskId],
      });
    return true;
  }

  const attempt = {
    ...intent.data,
    attemptId: randomUUID(),
    correlationId: randomUUID(),
    attemptedAt: Date.now(),
    creatorId: connectedAccountId,
  };
  const started = await beginJiraWrite(claim, attempt, async (tx) => {
    const [current] = await local(tx).for("update", { of: [task, activity] });
    return Boolean(current && current.content === before.content);
  });
  if (!started) {
    await settleJiraJob(claim, {
      state: "pending",
      lastErrorCode: null,
      runAt: new Date(),
    });
    return true;
  }
  const marker = jiraCommentMarker(
    secret,
    scope,
    attempt.attemptId,
    attempt.correlationId,
  );
  const access = { ...scope, accessToken };
  const result = await postJiraComment(access, body, marker);
  if (result.state === "retry") {
    await settleJiraJob(claim, {
      state: "pending",
      operationState: "prepared",
      lastErrorCode: "push_comment_rate_limited",
      runAt: result.retryAt,
    });
    return true;
  }
  if (result.state === "rejected") {
    await settleJiraJob(claim, {
      state: "needs_review",
      operationState: "failed",
      lastErrorCode: "push_comment_rejected",
    });
    return true;
  }
  if (
    result.state !== "created" ||
    !(await jiraPostedCommentMatches(
      { ...access, commentId: result.id },
      marker,
      connectedAccountId,
      attempt.attemptedAt,
    ).catch(() => false))
  ) {
    const saved = {
      ...attempt,
      ...(result.state === "created" && { knownJiraCommentId: result.id }),
    };
    await settleJiraJob(
      claim,
      {
        state: "needs_review",
        operationState: "outcome_unknown",
        lastErrorCode: "push_comment_unconfirmed",
        payload: saved,
      },
      async (tx) => {
        await enqueueJiraCommentRecovery(tx, {
          pairingId: id,
          generation: target.generation,
          aggregateKey: claim.aggregateKey,
          issueId,
          pushJobId: claim.id,
        });
      },
    );
    return true;
  }

  await settleJiraJob(
    claim,
    {
      state: "done",
      operationState: "confirmed",
      payload: { ...attempt, jiraCommentId: result.id },
    },
    async (tx) => {
      await linkPostedJiraComment(tx, {
        taskId,
        commentId,
        issueLinkId: before.issueLinkId,
        jiraCommentId: result.id,
      });
    },
  );
  return true;
}
