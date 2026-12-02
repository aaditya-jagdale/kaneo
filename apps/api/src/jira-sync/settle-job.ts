import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { jiraJobPairingReady } from "./job-pairing-ready";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const connection = schema.jiraConnectionTable;
const utcNow = sql`(clock_timestamp() AT TIME ZONE 'utc')`;

export type JiraClaim = Pick<
  typeof job.$inferSelect,
  "id" | "projectSyncId" | "generation" | "fence" | "type" | "payload"
>;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Settlement = { payload?: Record<string, unknown> } & (
  | { state: "done"; operationState?: "confirmed" }
  | {
      state: "pending";
      runAt: Date;
      lastErrorCode: string | null;
      operationState?: "prepared";
    }
  | { state: "failed"; lastErrorCode: string; operationState?: "failed" }
  | {
      state: "needs_review";
      lastErrorCode: string;
      operationState?: "outcome_unknown" | "confirmed" | "failed";
    }
);

class JiraClaimLost extends Error {}

export function settleJiraJob(
  claim: JiraClaim,
  settlement: Settlement,
  apply?: (tx: Transaction) => Promise<void>,
) {
  return updateClaim(
    claim,
    {
      lastErrorCode: null,
      runAt: new Date(),
      ...settlement,
      claimedBy: null,
      claimExpires: null,
    },
    apply,
  );
}

export function beginJiraWrite(
  claim: JiraClaim,
  payload?: Record<string, unknown>,
  stillCurrent?: (tx: Transaction) => Promise<boolean>,
) {
  return updateClaim(
    claim,
    { operationState: "in_flight", ...(payload && { payload }) },
    stillCurrent &&
      (async (tx) => {
        if (!(await stillCurrent(tx))) throw new JiraClaimLost();
      }),
  );
}

async function updateClaim(
  claim: JiraClaim,
  values: Partial<typeof job.$inferInsert>,
  apply?: (tx: Transaction) => Promise<void>,
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select({ projectId: pairing.projectId })
        .from(pairing)
        .innerJoin(connection, eq(connection.id, pairing.connectionId))
        .where(
          and(
            eq(pairing.id, claim.projectSyncId),
            claim.type === "recover_webhook_registration"
              ? undefined
              : eq(pairing.generation, claim.generation),
            jiraJobPairingReady(
              claim.type,
              claim.payload.bootstrapDrain === true,
            ),
            eq(connection.state, "active"),
          ),
        )
        // Local task edits can hold the task lock while inserting a job that references this pairing.
        .for("no key update", { of: pairing });
      if (!target) return false;

      const ownsClaim = and(
        eq(job.id, claim.id),
        eq(job.type, claim.type),
        eq(job.projectSyncId, claim.projectSyncId),
        eq(job.generation, claim.generation),
        eq(job.state, "running"),
        eq(job.fence, claim.fence),
        gt(job.claimExpires, utcNow),
        values.operationState === "in_flight"
          ? or(isNull(job.operationState), eq(job.operationState, "prepared"))
          : undefined,
      );
      const [current] = await tx
        .select({ id: job.id })
        .from(job)
        .where(ownsClaim)
        .for("update");
      if (!current) return false;

      await apply?.(tx);
      const [settled] = await tx
        .update(job)
        .set(
          values.payload && typeof claim.payload.reviewRetryOf === "string"
            ? {
                ...values,
                payload: {
                  ...values.payload,
                  reviewRetryOf: claim.payload.reviewRetryOf,
                },
              }
            : values,
        )
        .where(ownsClaim)
        .returning({ id: job.id });
      if (!settled) throw new JiraClaimLost();
      if (
        values.operationState === "in_flight" ||
        values.state === "needs_review"
      )
        await recordAdminAction(
          {
            actorUserId: null,
            action:
              values.state === "needs_review"
                ? "jira.job_needs_review"
                : "jira.write_attempt_started",
            targetType: "project",
            targetId: target.projectId,
            metadata: {
              pairingId: claim.projectSyncId,
              jobId: claim.id,
              jobType: claim.type,
              generation: claim.generation,
              reason: values.lastErrorCode,
            },
          },
          tx,
        );
      return true;
    });
  } catch (error) {
    if (error instanceof JiraClaimLost) return false;
    throw error;
  }
}
