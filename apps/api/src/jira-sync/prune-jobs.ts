import { and, asc, inArray, isNull, lte, or, sql } from "drizzle-orm";
import db, { schema } from "../database";

const job = schema.jiraJobTable;
const BATCH_SIZE = 500;
const historyCutoff = sql`(statement_timestamp() AT TIME ZONE 'utc') - interval '30 days'`;
const shortLivedTypes = [
  "refresh_issue",
  "refresh_comment",
  "scan_comments",
  "verify_task_access",
  "push_issue",
  "transition_issue",
];

export async function pruneJiraJobs() {
  return db.transaction(async (tx) => {
    const candidates = tx
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          inArray(job.state, ["done", "failed"]),
          inArray(job.type, shortLivedTypes),
          lte(job.runAt, historyCutoff),
          or(
            isNull(job.operationState),
            inArray(job.operationState, ["confirmed", "failed"]),
          ),
          // A repair still needs its unsuccessful descendants to report incomplete verification.
          sql`not exists (
            select 1 from jira_job repair
            where repair.id = ${job.payload}->>'repairId'
              and repair.type = 'repair_board'
              and repair.state in ('pending', 'running')
          )`,
        ),
      )
      .orderBy(asc(job.runAt), asc(job.id))
      .limit(BATCH_SIZE)
      .for("update", { skipLocked: true });

    const removed = await tx
      .delete(job)
      .where(inArray(job.id, candidates))
      .returning({ id: job.id });
    return removed.length === BATCH_SIZE;
  });
}
