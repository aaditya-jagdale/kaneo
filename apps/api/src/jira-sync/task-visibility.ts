import { type SQLWrapper, sql } from "drizzle-orm";
import {
  jiraConnectionTable,
  jiraIssueLinkTable,
  jiraProjectSyncTable,
  taskTable,
} from "../database/schema";

// Provisional maximum, pending live permission-revocation verification.
export const jiraVisibilityCutoff = sql`(statement_timestamp() AT TIME ZONE 'utc') - interval '1 hour'`;

export function jiraTaskVisible(
  taskId: SQLWrapper,
  projectId: SQLWrapper,
  publicOnly = false,
) {
  return sql`not exists (
    select 1
    from ${jiraIssueLinkTable} as issue_link
    join ${jiraProjectSyncTable} as issue_pairing on issue_pairing.id = issue_link.project_sync_id
    join ${jiraConnectionTable} as issue_connection on issue_connection.id = issue_pairing.connection_id
    where issue_link.task_id = ${taskId}
      and ${
        publicOnly
          ? sql`true`
          : sql`(
        issue_link.tombstoned_at is not null
        or issue_link.visibility <> 'ok'
        or issue_link.verified_at is null
        or issue_link.verified_at <= ${jiraVisibilityCutoff}
        or issue_pairing.kaneo_project_id is distinct from ${projectId}
        or issue_pairing.state <> 'active'
        or issue_pairing.visibility_gate <> 'open'
        or issue_pairing.approved_at is null
        or issue_connection.state <> 'active'
      )`
      }
  )`;
}

export function jiraTaskByIdVisible(taskId: SQLWrapper) {
  return sql`exists (
    select 1 from ${taskTable}
    where ${taskTable.id} = ${taskId}
      and ${jiraTaskVisible(taskTable.id, taskTable.projectId)}
  )`;
}
