import { and, asc, eq, inArray, lte, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db, { schema } from "../database";
import { jiraJobPairingReady } from "./job-pairing-ready";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const connection = schema.jiraConnectionTable;
const running = alias(job, "running_jira_job");
const utcNow = sql`(clock_timestamp() AT TIME ZONE 'utc')`;

export async function claimJiraJob(
  workerId: string,
  types?: string[],
  jobId?: string,
) {
  try {
    return await db.transaction(async (tx) => {
      const [next] = await tx
        .select({ id: job.id })
        .from(job)
        .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
        .innerJoin(connection, eq(connection.id, pairing.connectionId))
        .where(
          and(
            eq(job.state, "pending"),
            jobId ? eq(job.id, jobId) : undefined,
            lte(job.runAt, utcNow),
            // Webhook recovery may need to remove a registration from a fenced generation.
            or(
              eq(job.generation, pairing.generation),
              eq(job.type, "recover_webhook_registration"),
            ),
            jiraJobPairingReady(
              sql`${job.type}`,
              sql`${job.payload}->'bootstrapDrain' = 'true'::jsonb`,
            ),
            types ? inArray(job.type, types) : undefined,
            sql`(${job.type} <> 'push_comment' or ${job.payload}->>'issueId' is not null)`,
            eq(connection.state, "active"),
            notExists(
              tx
                .select({ id: running.id })
                .from(running)
                .where(
                  and(
                    eq(running.aggregateKey, job.aggregateKey),
                    or(
                      eq(running.state, "running"),
                      and(
                        eq(running.state, "needs_review"),
                        eq(running.operationState, "outcome_unknown"),
                        sql`${running.id} is distinct from ${job.payload}->>'reviewRetryOf'`,
                        sql`(${job.type} <> 'recover_comment_create' or
                          ${running.id} is distinct from ${job.payload}->>'pushJobId')`,
                      ),
                    ),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(job.runAt), asc(job.id))
        .limit(1)
        .for("update", { of: job, skipLocked: true });

      if (!next) return null;
      const [claimed] = await tx
        .update(job)
        .set({
          state: "running",
          claimedBy: workerId,
          claimExpires: sql`${utcNow} + interval '1 minute'`,
          fence: sql`${job.fence} + 1`,
          attempts: sql`${job.attempts} + 1`,
        })
        .where(eq(job.id, next.id))
        .returning();
      return claimed ?? null;
    });
  } catch (error) {
    const cause = (error as { cause?: unknown })?.cause ?? error;
    if (
      (cause as { code?: string })?.code === "23505" &&
      (cause as { constraint?: string })?.constraint ===
        "jira_job_one_running_per_aggregate"
    ) {
      return null;
    }
    throw error;
  }
}
