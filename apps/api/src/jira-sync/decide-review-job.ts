import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import {
  jiraBootstrapReviewTaskIds,
  jiraCreateCanRetry,
  jiraReviewDecisions,
  type JiraReviewAction,
} from "./review-action-options";

const {
  jiraJobTable: job,
  jiraProjectSyncTable: pairing,
  projectIssueProviderTable: owner,
  jiraConnectionTable: connection,
} = schema;

export async function decideJiraReview(input: {
  projectId: string;
  pairingId: string;
  jobId: string;
  actorId: string;
  action: JiraReviewAction;
  taskId?: string;
}) {
  const { projectId, pairingId, jobId, actorId, taskId, action } = input;
  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        state: pairing.state,
        workspaceId: pairing.workspaceId,
        generation: pairing.generation,
        connectionState: connection.state,
        gate: pairing.visibilityGate,
      })
      .from(pairing)
      .innerJoin(owner, eq(owner.projectId, pairing.projectId))
      .innerJoin(connection, eq(connection.id, pairing.connectionId))
      .where(
        and(
          eq(pairing.id, pairingId),
          eq(pairing.projectId, projectId),
          eq(owner.provider, "jira"),
          inArray(pairing.state, ["active", "bootstrapping", "paused"]),
          isNotNull(pairing.approvedAt),
        ),
      )
      .for("no key update", { of: pairing });
    if (!target)
      throw new HTTPException(409, {
        message: "Jira pairing is unavailable for review",
      });
    const [original] = await tx
      .select()
      .from(job)
      .where(
        and(
          eq(job.id, jobId),
          eq(job.projectSyncId, pairingId),
          eq(job.generation, target.generation),
          eq(job.state, "needs_review"),
          sql`${job.payload}->>'reviewJobId' is null`,
        ),
      )
      .for("update");
    if (!original)
      throw new HTTPException(409, {
        message: "Jira job is no longer available for review",
      });

    const [verification] = await tx
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.projectSyncId, pairingId),
          eq(job.generation, target.generation),
          inArray(job.state, ["pending", "running"]),
          sql`${job.payload}->>'reviewJobId' = ${jobId}`,
        ),
      )
      .limit(1);
    if (verification)
      throw new HTTPException(409, {
        message: "Jira candidate verification is in progress",
      });

    const originalPayload = original.payload;
    const batch = original.type === "bootstrap_export";
    const open = batch ? jiraBootstrapReviewTaskIds(originalPayload) : [];
    if (
      batch && open.length
        ? !taskId || !open.includes(taskId)
        : taskId !== undefined
    )
      throw new HTTPException(409, {
        message: "Select an unresolved task from this Jira batch",
      });

    let retryId: string | undefined;
    if (action === "retry") {
      if (
        original.operationState === "retired" ||
        !jiraCreateCanRetry(original.type, originalPayload) ||
        target.connectionState !== "active" ||
        (batch
          ? target.state !== "bootstrapping" || !taskId
          : target.state !== "active" || target.gate !== "open")
      )
        throw new HTTPException(409, {
          message: "This Jira job is unavailable for retry",
        });
      const comment = original.type === "push_comment";
      const intent = batch
        ? { taskIds: [taskId], requiresLegacyReview: false }
        : comment
          ? {
              taskId: originalPayload.taskId,
              commentId: originalPayload.commentId,
              issueId: originalPayload.issueId,
            }
          : { taskId: originalPayload.taskId };
      const [retry] = await tx
        .insert(job)
        .values({
          projectSyncId: pairingId,
          generation: target.generation,
          type: original.type,
          aggregateKey: original.aggregateKey,
          payload: { ...intent, reviewRetryOf: jobId },
          dedupeKey: JSON.stringify([
            "jira_review_retry",
            jobId,
            taskId ?? null,
          ]),
          operationState: "prepared",
        })
        .returning({ id: job.id });
      retryId = retry!.id;
    }
    const remaining = batch && open.length > 1;
    const item =
      taskId ??
      (typeof originalPayload.taskId === "string"
        ? originalPayload.taskId
        : "job");
    const decisions = jiraReviewDecisions(originalPayload);
    await tx
      .update(job)
      .set({
        state: remaining ? "needs_review" : "done",
        operationState: remaining ? original.operationState : "retired",
        lastErrorCode: remaining ? original.lastErrorCode : "review_" + action,
        payload: {
          ...originalPayload,
          reviewDecisions: {
            ...decisions,
            [item]: Object.hasOwn(decisions, item) ? decisions[item] : action,
          },
        },
      })
      .where(eq(job.id, jobId));
    await recordAdminAction(
      {
        actorUserId: actorId,
        action:
          action === "retry"
            ? "jira.retry_authorized"
            : "jira.operation_discarded",
        targetType: "project",
        targetId: projectId,
        metadata: {
          workspaceId: target.workspaceId,
          pairingId,
          jobId,
          taskId,
          retryId,
        },
      },
      tx,
    );
  });
  await publishEvent("project.updated", { projectId });
}
