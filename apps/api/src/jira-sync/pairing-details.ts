import { and, eq, ne, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { jiraVisibilityCutoff } from "./task-visibility";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;
const link = schema.jiraIssueLinkTable;
const comment = schema.jiraCommentLinkTable;
const currentJobs = sql`${job.projectSyncId} = jira_project_sync.id and ${job.generation} = jira_project_sync.generation`;

export type JiraBootstrapPhase =
  | "registering"
  | "waiting_for_delivery"
  | "importing"
  | "exporting"
  | "finishing";

export const jiraPairingDetails = {
  id: pairing.id,
  connectionId: pairing.connectionId,
  jiraBoardId: pairing.jiraBoardId,
  jiraProjectId: pairing.jiraProjectId,
  issueTypeId: pairing.issueTypeId,
  state: pairing.state,
  bootstrapApproved: sql<boolean>`${pairing.approvedAt} is not null`,
  visibilityGate: pairing.visibilityGate,
};

export async function getJiraPairing(projectId: string) {
  const [current] = await db
    .select({
      ...jiraPairingDetails,
      webhookCleanupPending: sql<boolean>`${pairing.state} = 'paused' and ${pairing.webhookId} is not null`,
      webhookExpiresAt: pairing.webhookExpiresAt,
      lastWebhookAt: pairing.lastWebhookAt,
      lastRepairAt: pairing.lastRepairAt,
      bootstrapPhase: sql<JiraBootstrapPhase | null>`case
        when ${pairing.state} <> 'bootstrapping' or ${pairing.approvedAt} is null then null
        when ${pairing.webhookId} is null then 'registering'
        when ${pairing.bootstrapCheckpoint}->>'verifiedAt' is null then 'waiting_for_delivery'
        when ${pairing.bootstrapCheckpoint}->>'resume' = 'true'
          or ${pairing.bootstrapCheckpoint}->>'caughtUpAt' is not null then 'finishing'
        when ${pairing.bootstrapCheckpoint}->>'enumeratedAt' is null then 'importing'
        else 'exporting'
      end`,
      queuedJobs: sql<number>`(
        select count(*)::int from ${job}
        where ${currentJobs} and ${job.state} in ('pending', 'running')
      )`,
      oldestPendingAt: sql<Date | null>`(
        select min(${job.createdAt}) from ${job}
        where ${currentJobs} and ${job.state} = 'pending'
      )`.mapWith(job.createdAt),
      linkedIssues: sql<number>`(
        select count(*)::int from ${link}
        where ${link.projectSyncId} = jira_project_sync.id and ${link.tombstonedAt} is null
      )`,
      expiredIssues: sql<number>`(
        select count(*)::int from ${link}
        where ${link.projectSyncId} = jira_project_sync.id and ${link.tombstonedAt} is null
          and ${link.verifiedAt} <= ${jiraVisibilityCutoff}
      )`,
      expiredComments: sql<number>`(
        select count(*)::int from ${comment} as comment_health
        join ${link} as issue_health on issue_health.id = comment_health.issue_link_id
        where issue_health.project_sync_id = jira_project_sync.id and issue_health.tombstoned_at is null
          and comment_health.tombstoned_at is null and comment_health.origin = 'jira'
          and comment_health.verified_at <= ${jiraVisibilityCutoff}
      )`,
      repairState: sql<(typeof job.$inferSelect)["state"] | null>`(
        select ${job.state} from ${job}
        where ${currentJobs} and ${job.type} = 'repair_board'
        order by ${job.runAt} desc, ${job.id} desc limit 1
      )`,
      webhookDegraded: sql<boolean>`coalesce(${pairing.webhookExpiresAt} <= (statement_timestamp() at time zone 'utc'), false)
        or exists (select 1 from ${job} where ${job.projectSyncId} = jira_project_sync.id
          and (${job.type} = 'recover_webhook_registration'
            or (${job.generation} = jira_project_sync.generation and ${job.type} in ('register_webhook', 'renew_webhook')))
          and ${job.state} <> 'done' and ${job.lastErrorCode} is not null)`,
    })
    .from(pairing)
    .where(
      and(eq(pairing.projectId, projectId), ne(pairing.state, "disconnected")),
    );
  return current ?? null;
}
