import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  jiraBootstrapReviewTaskIds,
  jiraCreateCanRetry,
} from "./review-action-options";
import db, { schema } from "../database";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const owner = schema.projectIssueProviderTable;

export async function listJiraReviews(input: {
  projectId: string;
  pairingId: string;
  after?: string;
}) {
  const rows = await db
    .select({
      id: job.id,
      type: job.type,
      reason: job.lastErrorCode,
      state: job.operationState,
      payload: job.payload,
      pairingState: pairing.state,
      taskId: sql<string | null>`${job.payload}->>'taskId'`,
      verification: sql<"pending" | "running" | "done" | "failed" | null>`(
      select case when verifier.state = 'needs_review' then 'failed' else verifier.state end from jira_job verifier
      where verifier.project_sync_id = ${job.projectSyncId}
        and verifier.generation = ${job.generation}
        and verifier.payload->>'reviewJobId' = ${job.id}
        and verifier.type in ('recover_issue_create', 'recover_comment_create')
        and verifier.state in ('pending', 'running', 'done', 'failed', 'needs_review')
      order by verifier.run_at desc, verifier.id desc limit 1
    )`,
    })
    .from(job)
    .innerJoin(
      pairing,
      and(
        eq(pairing.id, job.projectSyncId),
        eq(pairing.generation, job.generation),
      ),
    )
    .innerJoin(owner, eq(owner.projectId, pairing.projectId))
    .where(
      and(
        eq(pairing.projectId, input.projectId),
        eq(pairing.id, input.pairingId),
        eq(owner.provider, "jira"),
        inArray(pairing.state, ["active", "bootstrapping", "paused"]),
        eq(job.state, "needs_review"),
        sql`${job.payload}->>'reviewJobId' is null`,
        input.after ? gt(job.id, input.after) : undefined,
      ),
    )
    .orderBy(asc(job.id))
    .limit(21);
  const reviews = rows
    .slice(0, 20)
    .map(({ state, payload, pairingState, ...row }) => ({
      ...row,
      taskIds:
        row.type === "bootstrap_export"
          ? jiraBootstrapReviewTaskIds(payload)
          : [],
      canRetry:
        state !== "retired" &&
        (row.type === "bootstrap_export"
          ? pairingState === "bootstrapping" &&
            jiraBootstrapReviewTaskIds(payload).length > 0
          : pairingState === "active") &&
        jiraCreateCanRetry(row.type, payload),
      candidateKind:
        state !== "outcome_unknown"
          ? null
          : row.type === "push_comment"
            ? ("comment" as const)
            : ["create_issue", "bootstrap_export"].includes(row.type)
              ? ("issue" as const)
              : null,
    }));
  return { reviews, next: rows.length > 20 ? reviews[19]!.id : null };
}
