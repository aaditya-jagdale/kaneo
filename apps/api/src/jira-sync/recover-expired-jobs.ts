import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { enqueueJiraWebhookRegistrationRecovery } from "./enqueue-webhook-recovery";
import { enqueueJiraCommentRecovery } from "./enqueue-comment-recovery";

const job = schema.jiraJobTable;

export async function recoverExpiredJiraJobs() {
  return db.transaction(async (tx) => {
    const expired = tx
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.state, "running"),
          lte(job.claimExpires, sql`(clock_timestamp() AT TIME ZONE 'utc')`),
        ),
      )
      .orderBy(asc(job.claimExpires), asc(job.id))
      .limit(100)
      .for("update", { skipLocked: true });

    const recovered = await tx
      .update(job)
      .set({
        state: sql`case when ${job.operationState} = 'in_flight' and ${job.type} <> 'renew_webhook' then 'needs_review' else 'pending' end`,
        operationState: sql`case
          when ${job.operationState} = 'in_flight' and ${job.type} = 'renew_webhook' then 'prepared'
          when ${job.operationState} = 'in_flight' then 'outcome_unknown'
          else ${job.operationState} end`,
        lastErrorCode: sql`case when ${job.type} = 'register_webhook' and ${job.operationState} = 'in_flight'
          then 'webhook_registration_unconfirmed' else ${job.lastErrorCode} end`,
        claimedBy: null,
        claimExpires: null,
        fence: sql`${job.fence} + 1`,
      })
      .where(inArray(job.id, expired))
      .returning();
    for (const stale of recovered) {
      if (
        stale.type === "register_webhook" &&
        stale.operationState === "outcome_unknown"
      )
        await enqueueJiraWebhookRegistrationRecovery(tx, stale);
      if (
        stale.type === "push_comment" &&
        stale.operationState === "outcome_unknown" &&
        typeof stale.payload.issueId === "string"
      )
        await enqueueJiraCommentRecovery(tx, {
          pairingId: stale.projectSyncId,
          generation: stale.generation,
          aggregateKey: stale.aggregateKey,
          issueId: stale.payload.issueId,
          pushJobId: stale.id,
        });
    }
    return recovered.map(({ id, state }) => ({ id, state }));
  });
}
