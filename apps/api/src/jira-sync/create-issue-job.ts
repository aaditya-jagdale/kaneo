import { randomUUID } from "node:crypto";
import { and, eq, notExists } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { resolveFileSecret } from "../utils/file-secret";
import { jiraAssignees, kaneoAssignableMembers } from "./assignee-mapping";
import { getJiraAccessToken } from "./access-token";
import { bulkCreateJiraIssues } from "./bulk-create-issues";
import { claimJiraJob } from "./claim-job";
import { fingerprintJiraCreateFields } from "./create-issue-fingerprint";
import { enqueueJiraCreateVerification } from "./enqueue-create-verification";
import { jiraDueDay } from "./issue-fields";
import { markdownToJiraAdf } from "./markdown-to-adf";
import { jiraPriorityForTask } from "./priority-mapping";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import { jiraTaskLabelNames } from "./task-labels";
import { jiraLabelsFromKaneo } from "./label-names";

const payload = z.object({ taskId: z.string().min(1).max(64) });
const pairing = schema.jiraProjectSyncTable;
const task = schema.taskTable;
const link = schema.jiraIssueLinkTable;

export async function runJiraIssueCreate(workerId: string) {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) return false;
  const claim = await claimJiraJob(workerId, ["create_issue"]);
  if (!claim) return false;
  const parsed = payload.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!parsed.success || !target || target.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "create_issue_invalid_scope",
    });
    return true;
  }
  const { taskId } = parsed.data;
  const [local] = await db
    .select({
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
        eq(task.id, taskId),
        eq(task.projectId, target.projectId),
        notExists(
          db.select({ id: link.id }).from(link).where(eq(link.taskId, taskId)),
        ),
      ),
    );
  if (!local) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let accessToken: string;
  try {
    accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const scope = await readJiraBoardScope(target, accessToken);
    if (scope.hash !== target.approvedScopeHash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const paused = await settleJiraJob(
        claim,
        { state: "needs_review", lastErrorCode: "create_issue_scope_changed" },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused", visibilityGate: "quarantined" })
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
        runAt: new Date(Date.now() + 30_000),
        lastErrorCode: "create_issue_scope_unavailable",
      });
    }
    return true;
  }

  let description: ReturnType<typeof markdownToJiraAdf>;
  try {
    description = markdownToJiraAdf(local.description);
  } catch {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "create_issue_description_unsupported",
    });
    return true;
  }
  const attemptId = randomUUID();
  const correlationId = randomUUID();
  const attempt = {
    taskId,
    attemptId,
    correlationId,
    attemptedAt: Date.now(),
    creatorId: target.connectedAccountId,
    jiraProjectId: target.jiraProjectId,
    attemptedFields: fingerprintJiraCreateFields(secret, claim.id, local),
  };
  let assigneeId: string | undefined;
  if (
    !(await beginJiraWrite(claim, attempt, async (tx) => {
      const [current] = await tx
        .select({ id: task.id, userId: task.userId })
        .from(task)
        .where(
          and(
            eq(task.id, taskId),
            eq(task.projectId, target.projectId),
            notExists(
              tx
                .select({ id: link.id })
                .from(link)
                .where(eq(link.taskId, taskId)),
            ),
          ),
        )
        .for("update", { of: task });
      if (
        current?.userId &&
        current.userId === local.userId &&
        (await kaneoAssignableMembers(tx, target, [current.userId])).has(
          current.userId,
        )
      )
        assigneeId = Object.entries(jiraAssignees(target.fieldMapping)).find(
          ([, id]) => id === current.userId,
        )?.[0];
      return Boolean(current);
    }))
  ) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  const result = await bulkCreateJiraIssues({
    cloudId: target.cloudId,
    projectId: target.jiraProjectId,
    issueTypeId: target.issueTypeId,
    pairingId: target.id,
    accessToken,
    correlationSecret: secret,
    entries: [
      {
        taskId,
        title: local.title,
        dueDate: jiraDueDay(local.dueDate),
        assigneeId,
        labels: jiraLabelsFromKaneo(local.labels),
        priorityId: jiraPriorityForTask(target.fieldMapping, local.priority),
        description,
        attemptId,
        correlationId,
      },
    ],
  });
  const outcome = result.outcomes[0];
  if (outcome?.state !== "confirmed" || result.unassignedIssueIds.length) {
    const rejected =
      outcome?.state === "rejected" && !result.unassignedIssueIds.length;
    await settleJiraJob(claim, {
      state: "needs_review",
      operationState: rejected ? "failed" : "outcome_unknown",
      lastErrorCode: rejected
        ? "create_issue_rejected"
        : "create_issue_unconfirmed",
      payload: { ...attempt, ...result },
    });
    return true;
  }

  const issueId = outcome.jiraIssueId;
  await settleJiraJob(
    claim,
    {
      state: "done",
      operationState: "confirmed",
      payload: { ...attempt, issueId },
    },
    async (tx) => {
      await enqueueJiraCreateVerification(tx, {
        pairingId: target.id,
        cloudId: target.cloudId,
        generation: target.generation,
        bootstrap: false,
        taskId,
        issueId,
        createJobId: claim.id,
        attemptedFields: attempt.attemptedFields,
      });
    },
  );
  return true;
}
