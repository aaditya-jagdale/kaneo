import { and, eq, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm";
import { schema } from "../database";
import { jiraBootstrapActivationReady } from "./activation-ready";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;

export function jiraJobPairingReady(
  type: SQL | string,
  bootstrapDrain: SQL | boolean,
) {
  return or(
    sql`${type} = 'recover_webhook_registration'`,
    and(
      inArray(pairing.state, ["paused", "disconnected"]),
      sql`${type} = 'cleanup_webhook'`,
    ),
    and(
      eq(pairing.state, "active"),
      eq(pairing.visibilityGate, "open"),
      sql`${type} not in ('cleanup_webhook', 'register_webhook', 'activate_bootstrap',
        'bootstrap_import', 'bootstrap_issue', 'bootstrap_export', 'bootstrap_export_verify', 'bootstrap_catchup')`,
    ),
    and(
      eq(pairing.state, "bootstrapping"),
      isNotNull(pairing.approvedAt),
      or(
        sql`${type} = 'register_webhook'`,
        and(sql`${type} = 'renew_webhook'`, isNotNull(pairing.webhookId)),
        and(
          sql`${type} = 'activate_bootstrap'`,
          jiraBootstrapActivationReady(),
        ),
        and(
          sql`not coalesce(${pairing.bootstrapCheckpoint}->>'resume' = 'true', false)`,
          or(
            and(
              sql`${type} in ('refresh_issue', 'refresh_comment', 'scan_comments')`,
              sql`(${bootstrapDrain}) is true`,
              sql`${pairing.bootstrapCheckpoint}->>'caughtUpAt' is not null`,
            ),
            and(
              sql`${type} in ('bootstrap_import', 'bootstrap_issue', 'bootstrap_export_verify', 'recover_issue_create')`,
              isNotNull(pairing.webhookId),
              sql`${pairing.bootstrapCheckpoint}->>'verifiedAt' is not null`,
            ),
            and(
              sql`${type} = 'bootstrap_export'`,
              sql`${pairing.bootstrapCheckpoint}->>'enumeratedAt' is not null`,
              sql`not exists (
            select 1 from ${job} as import_job
            where import_job.project_sync_id = ${pairing.id}
              and import_job.generation = ${pairing.generation}
              and import_job.type = 'bootstrap_issue'
              and import_job.state in ('pending', 'running')
          )`,
            ),
            and(
              sql`${type} = 'bootstrap_catchup'`,
              sql`${pairing.bootstrapCheckpoint}->>'enumeratedAt' is not null`,
              sql`not exists (
            select 1 from ${job} as unfinished
            where unfinished.project_sync_id = ${pairing.id}
              and unfinished.generation = ${pairing.generation}
              and unfinished.type in ('bootstrap_issue', 'bootstrap_export', 'bootstrap_export_verify')
              and unfinished.state in ('pending', 'running')
          )`,
            ),
          ),
        ),
      ),
    ),
  );
}
