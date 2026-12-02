import { sql } from "drizzle-orm";
import type db from "../database";
import {
  importRunTable,
  jiraIssueLinkTable,
  jiraJobTable,
  taskTable,
} from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function snapshotJiraBootstrapExports(
  tx: Transaction,
  input: {
    pairingId: string;
    generation: number;
    projectId: string;
    workspaceId: string;
  },
) {
  const { pairingId, generation, projectId, workspaceId } = input;
  const aggregateKey = JSON.stringify(["bootstrap", pairingId]);
  await tx.execute(sql`
    with candidate_tasks as (
      select ${taskTable.id} as task_id,
        (row_number() over (order by ${taskTable.id}) - 1) / 50 as batch
      from ${taskTable}
      where ${taskTable.projectId} = ${projectId}
        and not exists (
          select 1 from ${jiraIssueLinkTable}
          where ${jiraIssueLinkTable.taskId} = ${taskTable.id}
        )
        and not exists (
          select 1 from ${jiraJobTable}
          where ${jiraJobTable.projectSyncId} = ${pairingId}
            and (
              (${jiraJobTable.type} = 'create_issue' and ${jiraJobTable.payload}->>'taskId' = ${taskTable.id})
              or (${jiraJobTable.type} = 'bootstrap_export' and ${jiraJobTable.payload}->'taskIds' ? ${taskTable.id})
            )
        )
    ),
    legacy_import as (
      select exists (
        select 1 from ${importRunTable}
        where ${importRunTable.workspaceId} = ${workspaceId}
          and ${importRunTable.source} = 'jira'
          and ${importRunTable.projects} @> jsonb_build_array(jsonb_build_object('projectId', ${projectId}::text))
      ) as requires_review
    )
    insert into ${jiraJobTable}
      (id, type, aggregate_key, project_sync_id, generation, payload, dedupe_key)
    select gen_random_uuid()::text, 'bootstrap_export', ${aggregateKey}, ${pairingId}, ${generation},
      jsonb_build_object(
        'taskIds', jsonb_agg(candidate_tasks.task_id order by candidate_tasks.task_id),
        'requiresLegacyReview', legacy_import.requires_review
      ),
      jsonb_build_array('bootstrap_export', ${pairingId}::text, ${generation}::int, candidate_tasks.batch)::text
    from candidate_tasks cross join legacy_import
    group by candidate_tasks.batch, legacy_import.requires_review
    on conflict (dedupe_key) do nothing
  `);
}
