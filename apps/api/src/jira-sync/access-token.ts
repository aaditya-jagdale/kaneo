import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
} from "../notification-preferences/secrets";
import { publishEvent } from "../events";
import { exchangeJiraGrant } from "./oauth-client";
import { withJiraRefreshLock } from "./refresh-lock";

const connection = schema.jiraConnectionTable;
const pairing = schema.jiraProjectSyncTable;
const tokens = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

async function readConnection(connectionId: string, workspaceId: string) {
  const [row] = await db
    .select()
    .from(connection)
    .where(
      and(
        eq(connection.id, connectionId),
        eq(connection.workspaceId, workspaceId),
      ),
    );
  if (!row || row.state !== "active") {
    throw new HTTPException(409, {
      message: "Jira connection needs authorization",
    });
  }
  return row;
}

function credentials(row: Awaited<ReturnType<typeof readConnection>>) {
  try {
    if (!isEncryptedSecret(row.credentialsEncrypted)) throw new Error();
    return tokens.parse(JSON.parse(decryptSecret(row.credentialsEncrypted)!));
  } catch {
    throw new HTTPException(503, {
      message: "Jira credentials could not be read",
    });
  }
}

function usable(row: Awaited<ReturnType<typeof readConnection>>) {
  return (row.tokenExpiresAt?.getTime() ?? 0) > Date.now() + 60_000;
}

export async function getJiraAccessToken(
  connectionId: string,
  workspaceId: string,
) {
  const original = await readConnection(connectionId, workspaceId);
  if (usable(original)) return credentials(original).accessToken;

  return withJiraRefreshLock(original.connectedAccountId, async () => {
    const current = await readConnection(connectionId, workspaceId);
    const { accessToken, refreshToken } = credentials(current);
    if (usable(current)) return accessToken;
    const unchanged = and(
      eq(connection.id, connectionId),
      eq(connection.workspaceId, workspaceId),
      eq(connection.state, "active"),
      eq(connection.credentialGeneration, current.credentialGeneration),
    );
    const refreshed = await exchangeJiraGrant({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).catch(async (error: unknown) => {
      if (!(error instanceof HTTPException) || error.status !== 409)
        throw error;
      const projects = await db.transaction(async (tx) => {
        const [changed] = await tx
          .update(connection)
          .set({
            state: "reauth_required",
            credentialGeneration: sql`${connection.credentialGeneration} + 1`,
          })
          .where(unchanged)
          .returning({ id: connection.id });
        if (!changed) return [];
        await recordAdminAction(
          {
            actorUserId: null,
            action: "jira.authorization_required",
            targetType: "workspace",
            targetId: workspaceId,
            metadata: { connectionId },
          },
          tx,
        );
        return tx
          .update(pairing)
          .set({
            state: "paused",
            visibilityGate: "quarantined",
            generation: sql`${pairing.generation} + 1`,
          })
          .where(
            and(
              eq(pairing.connectionId, connectionId),
              ne(pairing.state, "disconnected"),
            ),
          )
          .returning({ projectId: pairing.projectId });
      });
      for (const { projectId } of projects)
        await publishEvent("jira.project_quarantined", { projectId });
      throw error;
    });
    const [updated] = await db
      .update(connection)
      .set({
        credentialsEncrypted: encryptSecret(
          JSON.stringify({
            accessToken: refreshed.access_token,
            refreshToken: refreshed.refresh_token,
          }),
        )!,
        tokenExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
        credentialGeneration: sql`${connection.credentialGeneration} + 1`,
      })
      .where(unchanged)
      .returning({ id: connection.id });
    if (!updated)
      throw new HTTPException(503, {
        message: "Jira credentials changed during refresh",
      });
    return refreshed.access_token;
  });
}
