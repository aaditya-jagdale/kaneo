import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { encryptSecret } from "../notification-preferences/secrets";
import {
  exchangeJiraGrant,
  listJiraAuthorizedSites,
  readJiraConnectedAccount,
} from "./oauth-client";
import { consumeJiraOAuthState } from "./oauth-state";

const connection = schema.jiraConnectionTable;
const pairing = schema.jiraProjectSyncTable;
export const jiraConnectionDetails = {
  id: connection.id,
  cloudId: connection.cloudId,
  siteUrl: connection.siteUrl,
  state: connection.state,
};

export async function connectJiraWorkspace(input: {
  workspaceId: string;
  userId: string;
  callbackUrl: string;
  siteUrl: string;
  state: string;
  code: string;
}) {
  if (!(await consumeJiraOAuthState(input, input.state))) {
    throw new HTTPException(400, {
      message: "Invalid or expired Jira authorization state",
    });
  }
  const tokens = await exchangeJiraGrant({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.callbackUrl,
  });
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
  const sites = await listJiraAuthorizedSites(tokens.access_token);
  const site = sites.find(
    (resource) => new URL(resource.url).origin === input.siteUrl,
  );
  if (!site)
    throw new HTTPException(403, {
      message: "Jira has not authorized the selected site",
    });
  const account = await readJiraConnectedAccount(site.id, tokens.access_token);
  const credentialsEncrypted = encryptSecret(
    JSON.stringify({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
    }),
  )!;
  const values = {
    connectedAccountId: account.accountId,
    siteUrl: input.siteUrl,
    credentialsEncrypted,
    tokenExpiresAt: expiresAt,
    state: "active" as const,
  };

  const { connected, projects } = await db.transaction(async (tx) => {
    const [connected] = await tx
      .insert(connection)
      .values({ workspaceId: input.workspaceId, cloudId: site.id, ...values })
      .onConflictDoUpdate({
        target: [connection.workspaceId, connection.cloudId],
        set: {
          ...values,
          credentialGeneration: sql`${connection.credentialGeneration} + 1`,
        },
        setWhere: eq(connection.connectedAccountId, account.accountId),
      })
      .returning(jiraConnectionDetails);
    if (!connected) {
      throw new HTTPException(409, {
        message: "This site is connected to a different Atlassian account",
      });
    }
    const projects = await tx
      .update(pairing)
      .set({
        state: "paused",
        visibilityGate: "quarantined",
        generation: sql`${pairing.generation} + 1`,
      })
      .where(
        and(
          eq(pairing.connectionId, connected.id),
          ne(pairing.state, "disconnected"),
        ),
      )
      .returning({ projectId: pairing.projectId });
    await recordAdminAction(
      {
        actorUserId: input.userId,
        action: "jira.workspace_authorized",
        targetType: "workspace",
        targetId: input.workspaceId,
        metadata: { connectionId: connected.id },
      },
      tx,
    );
    return { connected, projects };
  });
  for (const { projectId } of projects)
    await publishEvent("jira.project_quarantined", { projectId });
  return connected;
}

export function listJiraConnections(workspaceId: string) {
  return db
    .select(jiraConnectionDetails)
    .from(connection)
    .where(eq(connection.workspaceId, workspaceId))
    .orderBy(connection.siteUrl);
}
