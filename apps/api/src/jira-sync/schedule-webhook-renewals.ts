import { sql } from "drizzle-orm";
import db, { schema } from "../database";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;

export async function scheduleJiraWebhookRenewals() {
  await db.execute(sql`
    insert into ${job} (id, type, project_sync_id, generation, aggregate_key, payload, dedupe_key, op_state)
    select gen_random_uuid()::text, 'renew_webhook', ${pairing.id}, ${pairing.generation},
      jsonb_build_array('webhook', ${pairing.id})::text,
      jsonb_build_object('webhookId', ${pairing.webhookId}),
      renewal.dedupe_key, 'prepared'
    from ${pairing}
    cross join lateral (
      select jsonb_build_array('renew_webhook', ${pairing.id}, ${pairing.generation},
        ${pairing.webhookGeneration}, ${pairing.webhookId}, ${pairing.webhookExpiresAt})::text as dedupe_key
    ) as renewal
    where ${pairing.state} in ('active', 'bootstrapping')
      and ${pairing.approvedAt} is not null
      and ${pairing.webhookId} is not null
      and (${pairing.webhookExpiresAt} is null or
        ${pairing.webhookExpiresAt} <= (statement_timestamp() at time zone 'utc') + interval '7 days')
      and not exists (select 1 from ${job} where ${job.dedupeKey} = renewal.dedupe_key)
    order by ${pairing.webhookExpiresAt} asc nulls first, ${pairing.id}
    limit 100
    on conflict (dedupe_key) do nothing
  `);
}
