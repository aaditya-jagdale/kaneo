import { retryJiraWebhookRegistrationCleanup } from "./enqueue-webhook-recovery";
import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { releaseIssueProvider } from "../integrations/issue-provider-ownership";
import { enqueueJiraWebhookCleanup } from "./enqueue-webhook-cleanup";
import { cleanupJiraPairingWebhook } from "./cleanup-pairing-webhook";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import { publishEvent } from "../events";

const pairing = schema.jiraProjectSyncTable;
const ownership = schema.projectIssueProviderTable;

export async function disconnectJiraPairing(
  projectId: string,
  pairingId: string,
  actorId: string | null = null,
) {
  const target = and(
    eq(pairing.projectId, projectId),
    eq(pairing.id, pairingId),
  );
  const disconnected = await db.transaction(async (tx) => {
    // Pairing creation reserves ownership before writing the pairing row.
    await tx
      .select({ projectId: ownership.projectId })
      .from(ownership)
      .where(eq(ownership.projectId, projectId))
      .for("update");
    const [existing] = await tx
      .select({
        id: pairing.id,
        generation: pairing.generation,
        state: pairing.state,
        connectionId: pairing.connectionId,
        workspaceId: pairing.workspaceId,
        cloudId: pairing.cloudId,
        webhookId: pairing.webhookId,
      })
      .from(pairing)
      .where(target)
      .for("update");
    if (!existing)
      throw new HTTPException(404, { message: "Jira pairing not found" });
    if (existing.state !== "disconnected") {
      await tx
        .update(pairing)
        .set({
          state: "disconnected",
          disconnectedAt: sql`(clock_timestamp() AT TIME ZONE 'utc')`,
          visibilityGate: "quarantined",
          generation: sql`${pairing.generation} + 1`,
          webhookGeneration: sql`${pairing.webhookGeneration} + 1`,
        })
        .where(and(target, ne(pairing.state, "disconnected")));
      await releaseIssueProvider(tx, projectId, "jira");
      await recordAdminAction(
        {
          actorUserId: actorId,
          action: "jira.pairing_disconnected",
          targetType: "project",
          targetId: projectId,
          metadata: { workspaceId: existing.workspaceId, pairingId },
        },
        tx,
      );
    }
    await enqueueJiraWebhookCleanup(tx, {
      ...existing,
      generation:
        existing.generation + (existing.state === "disconnected" ? 0 : 1),
    });
    await retryJiraWebhookRegistrationCleanup(tx, pairingId);
    return existing;
  });

  if (disconnected.state !== "disconnected")
    await publishEvent("jira.project_quarantined", { projectId });
  return cleanupJiraPairingWebhook(disconnected);
}
