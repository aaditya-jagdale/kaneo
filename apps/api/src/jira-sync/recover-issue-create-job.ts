import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { readJiraBoardScope } from "./read-board-scope";
import { resolveFileSecret } from "../utils/file-secret";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCreateVerification } from "./enqueue-create-verification";
import {
  jiraCreateMarker,
  matchesJiraCreateMarker,
  readJiraCreateEvidence,
} from "./issue-create-correlation";
import { readJiraRefreshTarget } from "./refresh-target";
import { jiraReviewDecisions } from "./review-action-options";
import { settleJiraJob } from "./settle-job";

const job = schema.jiraJobTable;
const boundedId = z.string().min(1).max(64);
const jiraId = z.string().regex(/^[1-9]\d{0,19}$/);
const attempt = z.object({
  attemptId: boundedId,
  correlationId: boundedId,
  taskId: boundedId,
  attemptedFields: z.record(z.string(), z.string()).optional(),
});
const outcome = z.discriminatedUnion("state", [
  z.object({
    taskId: boundedId,
    state: z.literal("confirmed"),
    jiraIssueId: jiraId,
  }),
  z.object({ taskId: boundedId, state: z.literal("unknown") }),
  z.object({ taskId: boundedId, state: z.literal("rejected") }),
]);
const evidenceWindow = z.object({
  creatorId: z.string().min(1),
  attemptedAt: z.number().int().positive(),
  outcomes: z.array(outcome).max(50).optional(),
  unassignedIssueIds: z.array(jiraId).max(50).default([]),
  unsupportedTaskIds: z.array(boundedId).max(50).default([]),
});
const RELEASE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CREATION_LATENCY_MS = 2 * 60 * 1000;
const CLOCK_SKEW_MS = 10_000;

export async function runJiraIssueCreateRecovery(workerId: string) {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) return false;
  const claim = await claimJiraJob(workerId, ["recover_issue_create"]);
  if (!claim) return false;
  const trigger = z
    .object({ issueId: jiraId, reviewJobId: boundedId.optional() })
    .safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!trigger.success || !target) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "create_recovery_invalid_scope",
    });
    return true;
  }
  const { issueId, reviewJobId } = trigger.data;
  const finish = async (
    result: Parameters<typeof settleJiraJob>[1],
    apply?: Parameters<typeof settleJiraJob>[2],
  ) => {
    const settled = await settleJiraJob(claim, result, apply);
    if (settled && reviewJobId && result.state !== "pending")
      await publishEvent("project.updated", { projectId: target.projectId });
    return settled;
  };
  const awaitingEvidence = and(
    eq(job.projectSyncId, target.id),
    eq(job.generation, target.generation),
    reviewJobId ? eq(job.id, reviewJobId) : undefined,
    inArray(job.type, ["create_issue", "bootstrap_export"]),
    inArray(job.operationState, ["in_flight", "outcome_unknown"]),
  );
  const [unresolved] = await db
    .select({ id: job.id })
    .from(job)
    .where(awaitingEvidence)
    .limit(1);
  if (!unresolved) {
    await finish({ state: "done" });
    return true;
  }
  const [checkable] = await db
    .select({ id: job.id })
    .from(job)
    .where(and(awaitingEvidence, eq(job.operationState, "outcome_unknown")))
    .limit(1);
  if (!checkable) {
    await finish({
      state: "pending",
      lastErrorCode: "create_recovery_waiting_for_write",
      runAt: new Date(Date.now() + 5_000),
    });
    return true;
  }

  let evidence: Awaited<ReturnType<typeof readJiraCreateEvidence>>;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    if (reviewJobId) {
      const scope = await readJiraBoardScope(target, accessToken);
      const visibility =
        scope.hash === target.approvedScopeHash &&
        (
          await checkJiraIssueVisibility({
            cloudId: target.cloudId,
            boardId: target.jiraBoardId,
            issueId,
            accessToken,
          })
        ).visible;
      if (!visibility) {
        await finish({
          state: "failed",
          lastErrorCode: "candidate_scope_unverified",
        });
        return true;
      }
    }
    evidence = await readJiraCreateEvidence({
      cloudId: target.cloudId,
      issueId,
      accessToken,
    });
  } catch {
    await finish(
      claim.attempts < 5
        ? {
            state: "pending",
            lastErrorCode: "create_recovery_unavailable",
            runAt: new Date(Date.now() + 30_000),
          }
        : {
            state: "needs_review",
            lastErrorCode: "create_recovery_unavailable",
          },
    );
    return true;
  }
  if (!evidence || evidence.marker.pairingId !== target.id) {
    await finish({ state: "done" });
    return true;
  }
  const marker = evidence.marker;
  const scope = {
    cloudId: target.cloudId,
    projectId: evidence.projectId,
    pairingId: target.id,
  };
  if (
    !matchesJiraCreateMarker(
      marker,
      jiraCreateMarker(secret, scope, marker.attemptId, marker.correlationId),
    )
  ) {
    await finish({ state: "done" });
    return true;
  }

  await finish({ state: "done" }, async (tx) => {
    const [original] = await tx
      .select()
      .from(job)
      .where(
        and(
          awaitingEvidence,
          eq(job.state, "needs_review"),
          eq(job.operationState, "outcome_unknown"),
          sql`(${job.payload}->>'attemptId' = ${marker.attemptId}
        or ${job.payload}->'attempts' @> jsonb_build_array(jsonb_build_object('attemptId', ${marker.attemptId}::text)))`,
        ),
      )
      .limit(1)
      .for("update", { of: job });
    if (!original) return;
    const recorded = evidenceWindow.safeParse(original.payload);
    const bootstrap = original.type === "bootstrap_export";
    const attempts = z
      .array(attempt)
      .min(1)
      .max(50)
      .safeParse(bootstrap ? original.payload.attempts : [original.payload]);
    if (!recorded.success || !attempts.success) return;
    const { attemptedAt, creatorId, unassignedIssueIds, unsupportedTaskIds } =
      recorded.data;
    if (
      evidence.projectId !==
        (original.payload.jiraProjectId ?? target.jiraProjectId) ||
      evidence.creatorId !== creatorId ||
      !Number.isFinite(evidence.createdAt) ||
      evidence.createdAt < attemptedAt - CLOCK_SKEW_MS ||
      evidence.createdAt > attemptedAt + MAX_CREATION_LATENCY_MS ||
      Date.now() > attemptedAt + RELEASE_AGE_MS ||
      (unassignedIssueIds.length > 0 && !unassignedIssueIds.includes(issueId))
    )
      return;

    const matched = attempts.data.find(
      (entry) =>
        entry.attemptId === marker.attemptId &&
        entry.correlationId === marker.correlationId,
    );
    const decisions = jiraReviewDecisions(original.payload);
    if (
      !matched ||
      Object.hasOwn(decisions, matched.taskId) ||
      (!bootstrap && !matched.attemptedFields)
    )
      return;
    const priorOutcomes =
      recorded.data.outcomes ??
      attempts.data.map(({ taskId }) => ({
        taskId,
        state: "unknown" as const,
      }));
    if (
      priorOutcomes.find(({ taskId }) => taskId === matched.taskId)?.state !==
        "unknown" ||
      priorOutcomes.some(
        (item) => item.state === "confirmed" && item.jiraIssueId === issueId,
      )
    )
      return;
    const outcomes = priorOutcomes.map((item) =>
      item.taskId === matched.taskId
        ? {
            taskId: item.taskId,
            state: "confirmed" as const,
            jiraIssueId: issueId,
          }
        : item,
    );
    const stillUnassigned = unassignedIssueIds.filter((id) => id !== issueId);
    const remainingOutcomes = outcomes.filter(
      ({ taskId }) => !Object.hasOwn(decisions, taskId),
    );
    const unknown =
      stillUnassigned.length > 0 ||
      remainingOutcomes.some((item) => item.state === "unknown");
    const rejected =
      unsupportedTaskIds.some((id) => !Object.hasOwn(decisions, id)) ||
      remainingOutcomes.some((item) => item.state === "rejected");
    await tx
      .update(job)
      .set({
        state: unknown || rejected ? "needs_review" : "done",
        operationState: unknown ? "outcome_unknown" : "confirmed",
        lastErrorCode: unknown
          ? "create_recovery_partial"
          : rejected
            ? "bootstrap_export_rejected"
            : null,
        payload: {
          ...original.payload,
          outcomes,
          unassignedIssueIds: stillUnassigned,
          ...(!bootstrap && { issueId }),
        },
      })
      .where(eq(job.id, original.id));
    await enqueueJiraCreateVerification(tx, {
      pairingId: target.id,
      generation: target.generation,
      cloudId: target.cloudId,
      bootstrap,
      issueId,
      taskId: matched.taskId,
      createJobId: original.id,
      attemptedFields: matched.attemptedFields,
    });
  });
  return true;
}
