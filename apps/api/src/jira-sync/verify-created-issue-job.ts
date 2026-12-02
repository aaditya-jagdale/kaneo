import { and, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "../database";
import { publishEvent } from "../events";
import { resolveFileSecret } from "../utils/file-secret";
import { getJiraAccessToken } from "./access-token";
import { readJiraIssueForSync } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCommentScan } from "./enqueue-comment-scan";
import { enqueueJiraIssueFields } from "./enqueue-issue-fields";
import { fingerprintJiraCreateFields } from "./create-issue-fingerprint";
import { jiraIssueFields, type JiraIssueField } from "./issue-fields";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";
import { jiraMappedStatus } from "./status-mapping";
import { canonicalJiraLabels, jiraLabelsFromKaneo } from "./label-names";
import { applyJiraTaskLabels, jiraTaskLabelNames } from "./task-labels";

const pairing = schema.jiraProjectSyncTable;
const task = schema.taskTable;
const link = schema.jiraIssueLinkTable;
const job = schema.jiraJobTable;
const exportRecord = z.object({
  taskId: z.string().min(1).max(64),
  issueId: z.string().regex(/^[1-9]\d{0,19}$/),
  createJobId: z.string().optional(),
  attemptedFields: z.record(z.string(), z.string()).optional(),
});
class ExportLinkConflict extends Error {}

export async function runJiraCreatedIssueVerification(workerId: string) {
  const claim = await claimJiraJob(workerId, [
    "bootstrap_export_verify",
    "verify_created_issue",
  ]);
  if (!claim) return false;

  const parsed = exportRecord.safeParse(claim.payload);
  if (!parsed.success) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_export_invalid_record",
    });
    return true;
  }
  const { taskId, issueId, createJobId, attemptedFields } = parsed.data;
  const target = await readJiraRefreshTarget(claim);
  const bootstrap = claim.type === "bootstrap_export_verify";
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (
    !target ||
    (bootstrap
      ? target.state !== "bootstrapping"
      : target.state !== "active" ||
        !secret ||
        !createJobId ||
        !attemptedFields)
  ) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "issue_create_verification_unavailable",
    });
    return true;
  }

  let issue: Awaited<ReturnType<typeof readJiraIssueForSync>>;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    issue = await readJiraIssueForSync({
      cloudId: target.cloudId,
      boardId: target.jiraBoardId,
      issueId,
      accessToken,
    });
  } catch {
    await settleJiraJob(claim, {
      state: "pending",
      runAt: new Date(Date.now() + 30_000),
      lastErrorCode: "bootstrap_export_verification_unavailable",
    });
    return true;
  }
  if (!issue.visible) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_export_" + issue.reason,
    });
    return true;
  }
  const verified = issue;
  const verifiedAt = new Date();
  let labelsChanged = false;
  try {
    const settled = await settleJiraJob(
      claim,
      { state: "done" },
      async (tx) => {
        // Use the same lock as incoming issue imports across overlapping Jira boards.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["jira-issue-link", target.cloudId, issueId])}, 0))`,
        );
        await tx
          .select({ id: task.id })
          .from(task)
          .where(eq(task.id, taskId))
          .for("update");
        const [local] = await tx
          .select({
            id: task.id,
            title: task.title,
            labels: jiraTaskLabelNames(target.workspaceId),
            userId: task.userId,
            dueDate: task.dueDate,
            description: task.description,
            priority: task.priority,
            columnId: task.columnId,
          })
          .from(task)
          .where(
            and(eq(task.id, taskId), eq(task.projectId, target.projectId)),
          );
        if (!local) throw new ExportLinkConflict();

        const existing = await tx
          .select({
            pairingId: link.projectSyncId,
            taskId: link.taskId,
            jiraIssueId: link.jiraIssueId,
            tombstonedAt: link.tombstonedAt,
          })
          .from(link)
          .innerJoin(pairing, eq(pairing.id, link.projectSyncId))
          .where(
            or(
              eq(link.taskId, taskId),
              and(
                eq(pairing.cloudId, target.cloudId),
                eq(link.jiraIssueId, issueId),
                ne(pairing.state, "disconnected"),
              ),
            ),
          );
        if (existing.length) {
          if (
            existing.length === 1 &&
            existing[0]?.pairingId === target.id &&
            existing[0].taskId === taskId &&
            existing[0].jiraIssueId === issueId &&
            !existing[0].tombstonedAt
          )
            return;
          throw new ExportLinkConflict();
        }

        await tx.insert(link).values({
          projectSyncId: target.id,
          taskId,
          jiraIssueId: issueId,
          snapshot: {
            title: verified.title,
            statusId: verified.statusId,
            ...(verified.dueDate !== undefined && {
              dueDate: verified.dueDate,
            }),
            ...(verified.description !== undefined && {
              description: verified.description,
            }),
            ...(verified.labels !== undefined && { labels: verified.labels }),
            ...(verified.assignee !== undefined && {
              assignee: verified.assignee,
            }),
            ...(verified.priority !== undefined && {
              priority: verified.priority,
            }),
          },
          visibility: "ok",
          verifiedAt,
        });
        await tx
          .update(job)
          .set({
            aggregateKey: JSON.stringify([target.cloudId, issueId]),
            payload: sql`${job.payload} || jsonb_build_object('issueId', ${issueId}::text)`,
          })
          .where(
            and(
              eq(job.projectSyncId, target.id),
              eq(job.generation, target.generation),
              eq(job.type, "push_comment"),
              eq(job.state, "pending"),
              sql`${job.payload}->>'taskId' = ${taskId}`,
            ),
          );
        await enqueueJiraCommentScan(tx, {
          pairingId: target.id,
          generation: target.generation,
          cloudId: target.cloudId,
          issueId,
          bootstrap,
          sourceJobId: claim.id,
        });
        const intents: (JiraIssueField | "status")[] = [];
        const desiredStatus = jiraMappedStatus(
          target.statusMapping,
          local.columnId,
        );
        if (desiredStatus && desiredStatus !== verified.statusId)
          intents.push("status");
        if (secret && createJobId && attemptedFields) {
          const current = fingerprintJiraCreateFields(
            secret,
            createJobId,
            local,
          );
          if (
            current.labels === attemptedFields.labels &&
            verified.labels !== undefined
          ) {
            labelsChanged = await applyJiraTaskLabels(
              tx,
              { taskId, workspaceId: target.workspaceId },
              canonicalJiraLabels(jiraLabelsFromKaneo(local.labels)),
              verified.labels,
            );
          }
          intents.push(
            ...jiraIssueFields.filter(
              (field) =>
                typeof attemptedFields[field] === "string" &&
                current[field] !== attemptedFields[field],
            ),
          );
        }
        await enqueueJiraIssueFields(tx, taskId, target.projectId, intents);
      },
    );
    if (settled && !bootstrap && labelsChanged)
      await publishEvent("task.labels_updated", {
        projectId: target.projectId,
        workspaceId: target.workspaceId,
        taskId,
        origin: "jira",
      });
    if (settled && !bootstrap)
      await publishEvent("task.updated", {
        projectId: target.projectId,
        taskId,
        origin: "jira",
      });
  } catch (error) {
    if (!(error instanceof ExportLinkConflict)) throw error;
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_export_link_conflict",
    });
  }
  return true;
}
