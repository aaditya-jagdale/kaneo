import { getDatabasePool } from "../src/database";
import { listIssueProviderConflicts } from "../src/jira-sync/list-provider-conflicts";

let pool: ReturnType<typeof getDatabasePool> | undefined;
try {
  pool = getDatabasePool();
  console.log(JSON.stringify(await listIssueProviderConflicts(), null, 2));
} catch {
  console.error("Could not list issue provider conflicts.");
  process.exitCode = 1;
} finally {
  await pool?.end();
}
