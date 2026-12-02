import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import db from "../database";
import {
  jiraProjectSyncTable as pairing,
  jiraJobTable as job,
} from "../database/schema";

export async function carryJiraJobsIntoResume(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  pairingId: string,
  generation: number,
) {
  await tx
    .update(job)
    .set({
      generation,
      claimExpires: null,
      claimedBy: null,
      fence: sql`${job.fence} + 1`,
      state: sql`case
      when ${job.state} = 'running' and ${job.operationState} = 'in_flight' then 'needs_review'
      when ${job.state} = 'running' or (
        ${job.state} = 'needs_review' and
        ${job.operationState} is distinct from 'outcome_unknown' and
        ${job.lastErrorCode} in (
          'create_issue_scope_changed', 'push_issue_scope_unverified',
          'push_comment_scope_unverified', 'transition_issue_scope_changed',
          'bootstrap_export_scope_changed'
        )
      ) then 'pending'
      else ${job.state} end`,
      lastErrorCode: sql`case when ${job.state} = 'running' and ${job.operationState} = 'in_flight'
        then 'pairing_paused_during_write' else ${job.lastErrorCode} end`,
      operationState: sql`case when ${job.state} = 'running' and ${job.operationState} = 'in_flight'
      then 'outcome_unknown' else ${job.operationState} end`,
    })
    .where(
      and(
        eq(job.projectSyncId, pairingId),
        lt(job.generation, generation),
        inArray(job.state, ["pending", "running", "needs_review"]),
        or(
          inArray(job.type, [
            "bootstrap_export",
            "bootstrap_export_verify",
            "verify_created_issue",
            "create_issue",
            "push_issue",
            "transition_issue",
            "push_comment",
          ]),
          and(
            inArray(job.type, [
              "recover_issue_create",
              "recover_comment_create",
            ]),
            inArray(job.state, ["pending", "running"]),
          ),
        ),
      ),
    );
}

// An outbox transaction may finish just after reapproval's carry-forward sweep.
export async function adoptLateJiraResumeIntents() {
  await db.execute(sql`
    with candidates as (
      select pending.id, resumed.generation
      from ${job} as pending
      join ${pairing} as resumed on resumed.id = pending.project_sync_id
      where pending.state = 'pending'
        and pending.attempts = 0
        and (pending.op_state is null or pending.op_state = 'prepared')
        and pending.type in ('create_issue', 'push_issue', 'transition_issue', 'push_comment')
        and pending.generation < resumed.generation
        and resumed.state = 'active' and resumed.visibility_gate = 'open'
        and resumed.bootstrap_checkpoint->>'resumeGeneration' = resumed.generation::text
      order by pending.run_at, pending.id
      limit 100
      for update of pending skip locked
    )
    update ${job} set generation = candidates.generation
    from candidates where ${job.id} = candidates.id
  `);
}
