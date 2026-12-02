import { and, eq, isNotNull, isNull } from "drizzle-orm";
import db, { schema } from "../database";
import { jiraJobPairingReady } from "./job-pairing-ready";
import type { JiraClaim } from "./settle-job";

const pairing = schema.jiraProjectSyncTable;
const owner = schema.projectIssueProviderTable;
const project = schema.projectTable;
const workspace = schema.workspaceTable;
const connection = schema.jiraConnectionTable;

export async function readJiraRefreshTarget(claim: JiraClaim) {
  const [target] = await db
    .select({ pairing, connectedAccountId: connection.connectedAccountId })
    .from(pairing)
    .innerJoin(owner, eq(owner.projectId, pairing.projectId))
    .innerJoin(project, eq(project.id, pairing.projectId))
    .innerJoin(workspace, eq(workspace.id, pairing.workspaceId))
    .innerJoin(connection, eq(connection.id, pairing.connectionId))
    .where(
      and(
        eq(pairing.id, claim.projectSyncId),
        eq(pairing.generation, claim.generation),
        jiraJobPairingReady(claim.type, claim.payload.bootstrapDrain === true),
        isNotNull(pairing.approvedAt),
        eq(owner.provider, "jira"),
        eq(connection.state, "active"),
        isNull(project.archivedAt),
        isNull(workspace.archivedAt),
      ),
    );
  return (
    target && {
      ...target.pairing,
      connectedAccountId: target.connectedAccountId,
    }
  );
}
