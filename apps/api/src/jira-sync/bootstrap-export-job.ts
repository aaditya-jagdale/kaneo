import { randomUUID } from "node:crypto";
import { and, eq, inArray, notExists } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { resolveFileSecret } from "../utils/file-secret";
import { jiraAssignees, kaneoAssignableMembers } from "./assignee-mapping";
import { publishEvent } from "../events";
import { getJiraAccessToken } from "./access-token";
import { bulkCreateJiraIssues } from "./bulk-create-issues";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCreateVerification } from "./enqueue-create-verification";
import { fingerprintJiraCreateFields } from "./create-issue-fingerprint";
import { jiraDueDay } from "./issue-fields";
import { markdownToJiraAdf } from "./markdown-to-adf";
import { jiraPriorityForTask } from "./priority-mapping";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import { jiraTaskLabelNames } from "./task-labels";
import { jiraLabelsFromKaneo } from "./label-names";

const pairing = schema.jiraProjectSyncTable;
const task = schema.taskTable;
const link = schema.jiraIssueLinkTable;
const batch = z.object({
  taskIds: z.array(z.string().min(1).max(64)).min(1).max(50),
  requiresLegacyReview: z.boolean(),
});

export async function runJiraBootstrapExport(workerId: string) {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) return false;
  const claim = await claimJiraJob(workerId, ["bootstrap_export"]);
  if (!claim) return false;
  const saved = batch.safeParse(claim.payload);
  if (!saved.success) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "bootstrap_export_invalid_batch",
    });
    return true;
  }
  if (saved.data.requiresLegacyReview) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_export_legacy_review",
    });
    return true;
  }
  const target = await readJiraRefreshTarget(claim);
  if (target?.state !== "bootstrapping") return true;

  const tasks = await db
    .select({
      id: task.id,
      title: task.title,
      labels: jiraTaskLabelNames(target.workspaceId),
      userId: task.userId,
      dueDate: task.dueDate,
      priority: task.priority,
      description: task.description,
    })
    .from(task)
    .where(
      and(
        eq(task.projectId, target.projectId),
        inArray(task.id, saved.data.taskIds),
        notExists(
          db.select({ id: link.id }).from(link).where(eq(link.taskId, task.id)),
        ),
      ),
    )
    .orderBy(task.id);
  if (!tasks.length) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let token: string;
  try {
    token = await getJiraAccessToken(target.connectionId, target.workspaceId);
    const scope = await readJiraBoardScope(target, token);
    if (scope.hash !== target.approvedScopeHash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const paused = await settleJiraJob(
        claim,
        {
          state: "needs_review",
          lastErrorCode: "bootstrap_export_scope_changed",
        },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused" })
            .where(eq(pairing.id, target.id));
        },
      );
      if (paused)
        await publishEvent("jira.project_quarantined", {
          projectId: target.projectId,
        });
    } else {
      await settleJiraJob(claim, {
        state: "pending",
        lastErrorCode: "bootstrap_export_scope_unavailable",
        runAt: new Date(Date.now() + 30_000),
      });
    }
    return true;
  }
  const accountByUser = new Map(
    Object.entries(jiraAssignees(target.fieldMapping)).map(
      ([account, user]) => [user, account],
    ),
  );
  const assignable = await kaneoAssignableMembers(
    db,
    target,
    tasks.flatMap(({ userId }) =>
      userId && accountByUser.has(userId) ? [userId] : [],
    ),
  );
  const unsupportedTaskIds: string[] = [];
  const attempts = tasks.flatMap(
    ({ id, title, dueDate, description, priority, userId, labels }) => {
      try {
        return [
          {
            taskId: id,
            title,
            dueDate: jiraDueDay(dueDate),
            assigneeId:
              userId && assignable.has(userId)
                ? accountByUser.get(userId)
                : undefined,
            labels: jiraLabelsFromKaneo(labels),
            priorityId: jiraPriorityForTask(target.fieldMapping, priority),
            description: markdownToJiraAdf(description),
            attemptId: randomUUID(),
            correlationId: randomUUID(),
            attemptedFields: fingerprintJiraCreateFields(secret, claim.id, {
              title,
              dueDate,
              description,
              priority,
              userId,
              labels,
            }),
          },
        ];
      } catch {
        unsupportedTaskIds.push(id);
        return [];
      }
    },
  );
  const payload = {
    ...saved.data,
    attemptedAt: Date.now(),
    creatorId: target.connectedAccountId,
    jiraProjectId: target.jiraProjectId,
    ...(unsupportedTaskIds.length && { unsupportedTaskIds }),
    attempts: attempts.map(
      ({ taskId, attemptId, correlationId, attemptedFields }) => ({
        taskId,
        attemptId,
        correlationId,
        attemptedFields,
      }),
    ),
  };
  if (!attempts.length) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_export_unsupported_description",
      payload,
    });
    return true;
  }
  if (!(await beginJiraWrite(claim, payload))) return true;

  const result = await bulkCreateJiraIssues({
    cloudId: target.cloudId,
    projectId: target.jiraProjectId,
    issueTypeId: target.issueTypeId,
    pairingId: target.id,
    accessToken: token,
    correlationSecret: secret,
    entries: attempts,
  });
  const unknown =
    result.unassignedIssueIds.length > 0 ||
    result.outcomes.some(({ state }) => state === "unknown");
  const rejected =
    unsupportedTaskIds.length > 0 ||
    result.outcomes.some(({ state }) => state === "rejected");
  const settledPayload = { ...payload, ...result };
  await settleJiraJob(
    claim,
    unknown || rejected
      ? {
          state: "needs_review",
          operationState: unknown ? "outcome_unknown" : "confirmed",
          lastErrorCode: unknown
            ? "bootstrap_export_unconfirmed"
            : "bootstrap_export_rejected",
          payload: settledPayload,
        }
      : { state: "done", operationState: "confirmed", payload: settledPayload },
    async (tx) => {
      const confirmed = result.outcomes.filter(
        (outcome) => outcome.state === "confirmed",
      );
      for (const { taskId, jiraIssueId } of confirmed) {
        await enqueueJiraCreateVerification(tx, {
          pairingId: target.id,
          generation: target.generation,
          cloudId: target.cloudId,
          bootstrap: true,
          taskId,
          issueId: jiraIssueId,
          createJobId: claim.id,
          attemptedFields: attempts.find((attempt) => attempt.taskId === taskId)
            ?.attemptedFields,
        });
      }
    },
  );
  return true;
}
