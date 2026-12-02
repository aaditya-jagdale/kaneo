import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { readJiraBoardScope } from "./read-board-scope";
import { resolveFileSecret } from "../utils/file-secret";
import { getJiraAccessToken } from "./access-token";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { linkPostedJiraComment } from "./link-posted-comment";
import {
  jiraCommentMarker,
  jiraPostedCommentMatches,
} from "./post-jira-comment";
import { jiraEntityId, readJiraCommentPage } from "./read-jira-comment";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";

const boundedId = z.string().min(1).max(64);
const trigger = z.object({
  issueId: jiraEntityId,
  pushJobId: boundedId,
  jiraCommentId: jiraEntityId.optional(),
  reviewJobId: boundedId.optional(),
});
const attempt = z.object({
  issueId: jiraEntityId,
  commentId: boundedId,
  taskId: boundedId,
  attemptId: z.string().uuid(),
  correlationId: z.string().uuid(),
  attemptedAt: z.number().int().positive(),
  creatorId: z.string().min(1),
  knownJiraCommentId: jiraEntityId.optional(),
});
const job = schema.jiraJobTable;
const link = schema.jiraIssueLinkTable;
const task = schema.taskTable;

export async function runJiraCommentCreateRecovery(workerId: string) {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) return false;
  const claim = await claimJiraJob(workerId, ["recover_comment_create"]);
  if (!claim) return false;
  const requested = trigger.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!requested.success || target?.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "comment_recovery_invalid_scope",
    });
    return true;
  }
  const { issueId, pushJobId, jiraCommentId, reviewJobId } = requested.data;
  const finish = async (apply?: Parameters<typeof settleJiraJob>[2]) => {
    const settled = await settleJiraJob(claim, { state: "done" }, apply);
    if (settled && reviewJobId)
      await publishEvent("project.updated", { projectId: target.projectId });
  };
  const unresolved = and(
    eq(job.id, pushJobId),
    eq(job.projectSyncId, target.id),
    eq(job.generation, target.generation),
    eq(job.type, "push_comment"),
    eq(job.state, "needs_review"),
    eq(job.operationState, "outcome_unknown"),
  );
  const [original] = await db
    .select({ payload: job.payload })
    .from(job)
    .where(unresolved);
  const parsed = attempt.safeParse(original?.payload);
  if (!original || !parsed.success || parsed.data.issueId !== issueId) {
    await finish();
    return true;
  }
  const {
    knownJiraCommentId,
    attemptId,
    correlationId,
    attemptedAt,
    creatorId,
    taskId,
    commentId,
  } = parsed.data;
  if (
    Date.now() - attemptedAt > 86_400_000 ||
    (knownJiraCommentId &&
      jiraCommentId &&
      knownJiraCommentId !== jiraCommentId)
  ) {
    await finish();
    return true;
  }

  const scope = { cloudId: target.cloudId, pairingId: target.id, issueId };
  const marker = jiraCommentMarker(secret, scope, attemptId, correlationId);
  let match: string | undefined;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    if (
      reviewJobId &&
      (await readJiraBoardScope(target, accessToken)).hash !==
        target.approvedScopeHash
    ) {
      await finish();
      return true;
    }
    const parent = await checkJiraIssueVisibility({
      ...scope,
      accessToken,
      boardId: target.jiraBoardId,
    });
    if (parent.visible) {
      const access = { ...scope, accessToken };
      const candidate = knownJiraCommentId ?? jiraCommentId;
      const candidates = candidate
        ? [candidate]
        : ((await readJiraCommentPage(access, 0, true))?.comments.map(
            ({ id }) => id,
          ) ?? []);
      const signal = AbortSignal.timeout(20_000);
      const matches: string[] = [];
      for (let offset = 0; offset < candidates.length; offset += 4) {
        await Promise.all(
          candidates.slice(offset, offset + 4).map(async (id) => {
            if (
              await jiraPostedCommentMatches(
                { ...access, commentId: id, signal },
                marker,
                creatorId,
                attemptedAt,
              )
            )
              matches.push(id);
          }),
        );
      }
      if (matches.length === 1) [match] = matches;
    }
  } catch {
    // An incomplete scan cannot identify a unique match. Keep the original write blocked.
  }
  if (!match) {
    await finish();
    return true;
  }
  const candidate = match;
  await finish(async (tx) => {
    const [current] = await tx
      .select({ payload: job.payload })
      .from(job)
      .where(unresolved)
      .for("update", { of: job });
    if (!current || current.payload.attemptId !== attemptId) return;
    const [parent] = await tx
      .select({ id: link.id })
      .from(link)
      .innerJoin(task, eq(task.id, link.taskId))
      .where(
        and(
          eq(link.projectSyncId, target.id),
          eq(link.jiraIssueId, issueId),
          eq(link.taskId, taskId),
          eq(task.projectId, target.projectId),
          isNull(link.tombstonedAt),
        ),
      )
      .for("update", { of: task });
    if (!parent) return;
    await linkPostedJiraComment(tx, {
      taskId,
      commentId,
      issueLinkId: parent.id,
      jiraCommentId: candidate,
    });
    await tx
      .update(job)
      .set({
        state: "done",
        operationState: "confirmed",
        lastErrorCode: null,
        payload: { ...current.payload, jiraCommentId: candidate },
      })
      .where(unresolved);
  });
  return true;
}
