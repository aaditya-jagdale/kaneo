import { retryJiraWebhookRegistrationCleanup } from "./enqueue-webhook-recovery";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { enqueueJiraWebhookCleanup } from "./enqueue-webhook-cleanup";
import { resetJiraPairingVisibility } from "./reset-pairing-visibility";
import { cleanupJiraPairingWebhook } from "./cleanup-pairing-webhook";

const { jiraProjectSyncTable: pairing, jiraJobTable: job } = schema;

export async function pauseJiraPairing(input: {
  projectId: string;
  pairingId: string;
  actorId: string;
}) {
  const { projectId, pairingId, actorId } = input;
  const paused = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: pairing.id,
        state: pairing.state,
        connectionId: pairing.connectionId,
        workspaceId: pairing.workspaceId,
        cloudId: pairing.cloudId,
        generation: pairing.generation,
        webhookId: pairing.webhookId,
      })
      .from(pairing)
      .where(
        and(
          eq(pairing.projectId, projectId),
          eq(pairing.id, pairingId),
          inArray(pairing.state, ["active", "bootstrapping", "paused"]),
        ),
      )
      .for("no key update");
    if (!existing)
      throw new HTTPException(404, { message: "Jira pairing not found" });
    await retryJiraWebhookRegistrationCleanup(tx, pairingId);
    if (existing.state === "paused") {
      await enqueueJiraWebhookCleanup(tx, existing);
      return { ...existing, changed: false };
    }

    const generation = existing.generation + 1;
    await tx
      .update(pairing)
      .set({
        state: "paused",
        visibilityGate: "quarantined",
        generation,
        webhookGeneration: sql`${pairing.webhookGeneration} + 1`,
      })
      .where(eq(pairing.id, pairingId));
    await tx
      .update(job)
      .set({
        generation,
        claimExpires: null,
        claimedBy: null,
        fence: sql`${job.fence} + 1`,
        state: sql`case when ${job.state} <> 'running' then ${job.state}
        when ${job.operationState} = 'in_flight' then 'needs_review' else 'pending' end`,
        operationState: sql`case when ${job.state} = 'running' and ${job.operationState} = 'in_flight'
        then 'outcome_unknown' else ${job.operationState} end`,
        lastErrorCode: sql`case when ${job.state} = 'running' and ${job.operationState} = 'in_flight'
        then 'pairing_paused_during_write' else ${job.lastErrorCode} end`,
      })
      .where(
        and(
          eq(job.projectSyncId, pairingId),
          eq(job.generation, existing.generation),
          inArray(job.state, ["pending", "running", "needs_review"]),
          notInArray(job.type, ["register_webhook", "renew_webhook"]),
        ),
      );
    await resetJiraPairingVisibility(tx, pairingId);
    await recordAdminAction(
      {
        actorUserId: actorId,
        action: "jira.pairing_paused",
        targetType: "project",
        targetId: projectId,
        metadata: { workspaceId: existing.workspaceId, pairingId, generation },
      },
      tx,
    );
    await enqueueJiraWebhookCleanup(tx, { ...existing, generation });
    return { ...existing, changed: true };
  });
  if (paused.changed)
    await publishEvent("jira.project_quarantined", { projectId });
  return cleanupJiraPairingWebhook(paused);
}
