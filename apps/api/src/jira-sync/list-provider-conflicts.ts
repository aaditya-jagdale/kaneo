import { and, eq, inArray, sql } from "drizzle-orm";
import db, { schema } from "../database";

export async function listIssueProviderConflicts() {
  const integration = schema.integrationTable;
  return db
    .select({
      projectId: integration.projectId,
      providers: sql<
        string[]
      >`array_agg(${integration.type} order by ${integration.type})`,
    })
    .from(integration)
    .where(
      and(
        eq(integration.isActive, true),
        inArray(integration.type, ["github", "gitlab", "gitea"]),
      ),
    )
    .groupBy(integration.projectId)
    .having(sql`count(*) > 1`)
    .orderBy(integration.projectId);
}
