import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db, { schema } from "../database";

const pairing = schema.jiraProjectSyncTable;
const job = alias(schema.jiraJobTable, "bootstrap_unresolved_job");

export function jiraBootstrapActivationReady() {
  const unresolved = db
    .select({ id: job.id })
    .from(job)
    .where(
      and(
        eq(job.projectSyncId, pairing.id),
        eq(job.generation, pairing.generation),
        or(
          eq(job.operationState, "outcome_unknown"),
          and(
            or(
              inArray(job.type, [
                "register_webhook",
                "renew_webhook",
                "bootstrap_import",
                "bootstrap_issue",
                "bootstrap_export",
                "bootstrap_export_verify",
                "bootstrap_catchup",
              ]),
              sql`${job.payload}->'bootstrapDrain' = 'true'::jsonb`,
            ),
            or(
              inArray(job.state, ["pending", "running", "needs_review"]),
              and(
                eq(job.state, "failed"),
                sql`(
                ${job.type} <> 'bootstrap_issue'
                or ${job.lastErrorCode} is null
                or ${job.lastErrorCode} not in (
                  'bootstrap_issue_restricted',
                  'bootstrap_issue_membership_unverified',
                  'bootstrap_issue_security_unverified'
                )
              )`,
              ),
            ),
          ),
        ),
      ),
    );
  return and(
    isNotNull(pairing.approvedScopeHash),
    isNotNull(pairing.webhookId),
    gt(pairing.webhookExpiresAt, sql`(clock_timestamp() AT TIME ZONE 'utc')`),
    or(
      and(
        sql`${pairing.bootstrapCheckpoint}->>'resume' = 'true'`,
        sql`${pairing.bootstrapCheckpoint}->>'verifiedAt' is not null`,
      ),
      and(
        sql`${pairing.bootstrapCheckpoint}->>'caughtUpAt' is not null`,
        notExists(unresolved),
      ),
    ),
  );
}
