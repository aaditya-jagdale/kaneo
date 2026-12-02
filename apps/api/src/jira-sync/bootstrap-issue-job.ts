import { and, eq, inArray, ne, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { mappedKaneoAssignee } from "./assignee-mapping";
import { readRetiredIssueCreate } from "./retired-issue-create";
import { settleLateJiraCreate } from "./record-late-create";
import { unresolvedCreateMayOwnIssue } from "./unresolved-issue-creates";
import { getJiraAccessToken } from "./access-token";
import { readJiraIssueForSync } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCommentScan } from "./enqueue-comment-scan";
import { persistImportedJiraIssue } from "./persist-imported-issue";
import { settleJiraJob } from "./settle-job";
import { jiraMappedColumn } from "./status-mapping";
import { taskPriorityForJira } from "./priority-mapping";

const pairing = schema.jiraProjectSyncTable;
const link = schema.jiraIssueLinkTable;
class JiraIssueOverlap extends Error {}
class JiraIssuePendingCreate extends Error {}

export async function runJiraBootstrapIssue(workerId: string) {
  const claim = await claimJiraJob(workerId, ["bootstrap_issue"]);
  if (!claim) return false;
  const issueId = claim.payload.issueId;
  if (typeof issueId !== "string" || !/^[1-9]\d{0,19}$/.test(issueId)) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "bootstrap_issue_id_invalid",
    });
    return true;
  }

  const [target] = await db
    .select()
    .from(pairing)
    .where(
      and(
        eq(pairing.id, claim.projectSyncId),
        eq(pairing.generation, claim.generation),
        eq(pairing.state, "bootstrapping"),
      ),
    );
  if (!target) return true;

  let retiredId: string | undefined;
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
    if (issue.visible)
      retiredId = await readRetiredIssueCreate({
        cloudId: target.cloudId,
        issueId,
        accessToken,
      });
  } catch {
    await settleJiraJob(claim, {
      state: "pending",
      lastErrorCode: "bootstrap_issue_unavailable",
      runAt: new Date(Date.now() + 30_000),
    });
    return true;
  }

  if (!issue.visible) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "bootstrap_issue_" + issue.reason,
    });
    return true;
  }
  if (retiredId) {
    await settleLateJiraCreate(claim, {
      originalId: retiredId,
      candidateId: issueId,
      kind: "issue",
    });
    return true;
  }
  const verified = issue;
  const column = jiraMappedColumn(target.statusMapping, verified.statusId);
  try {
    await settleJiraJob(claim, { state: "done" }, async (tx) => {
      const verification = schema.jiraJobTable;
      const [pending] = await tx
        .select({ id: verification.id })
        .from(verification)
        .innerJoin(pairing, eq(pairing.id, verification.projectSyncId))
        .where(
          and(
            eq(pairing.cloudId, target.cloudId),
            ne(pairing.state, "disconnected"),
            inArray(verification.type, [
              "bootstrap_export_verify",
              "verify_created_issue",
            ]),
            ne(verification.state, "done"),
            sql`${verification.payload}->>'issueId' = ${issueId}`,
          ),
        )
        .limit(1);
      if (
        pending ||
        (await unresolvedCreateMayOwnIssue(
          tx,
          target.id,
          target.cloudId,
          issueId,
        ))
      )
        throw new JiraIssuePendingCreate();
      const result = await persistImportedJiraIssue(tx, {
        projectSyncId: target.id,
        projectId: target.projectId,
        cloudId: target.cloudId,
        issueId,
        title: verified.title,
        dueDate: verified.dueDate,
        description: verified.description,
        workspaceId: target.workspaceId,
        labels: verified.labels,
        jiraAssigneeId: verified.assignee,
        userId: await mappedKaneoAssignee(tx, target, verified.assignee),
        jiraPriorityId: verified.priority,
        priority: taskPriorityForJira(target.fieldMapping, verified.priority),
        jiraStatusId: verified.statusId,
        mappedColumnId: column,
      });
      if (result.outcome === "overlap") throw new JiraIssueOverlap();
      if (result.outcome === "tombstoned") return;
      await enqueueJiraCommentScan(tx, {
        pairingId: target.id,
        generation: target.generation,
        cloudId: target.cloudId,
        issueId,
        bootstrap: true,
        sourceJobId: claim.id,
      });
      if (result.outcome === "existing") {
        await tx
          .insert(schema.jiraJobTable)
          .values({
            type: "refresh_issue",
            projectSyncId: target.id,
            generation: target.generation,
            aggregateKey: claim.aggregateKey,
            payload: { issueId },
            dedupeKey: JSON.stringify([
              "bootstrap_linked_issue",
              target.id,
              target.generation,
              issueId,
            ]),
          })
          .onConflictDoNothing({ target: schema.jiraJobTable.dedupeKey });
        return;
      }
      await tx
        .update(link)
        .set({ visibility: "ok", verifiedAt: new Date() })
        .where(
          and(eq(link.projectSyncId, target.id), eq(link.jiraIssueId, issueId)),
        );
    });
  } catch (error) {
    if (error instanceof JiraIssuePendingCreate) {
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(Date.now() + 30_000),
        lastErrorCode: "bootstrap_issue_waiting_for_create",
      });
      return true;
    }
    if (!(error instanceof JiraIssueOverlap)) throw error;
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "bootstrap_issue_overlapping_link",
    });
  }
  return true;
}
