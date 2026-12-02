import { and, eq } from "drizzle-orm";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { claimJiraJob } from "./claim-job";
import { deleteJiraPairingWebhook } from "./cleanup-pairing-webhook";
import { settleJiraJob } from "./settle-job";

const pairing = schema.jiraProjectSyncTable;

export async function runJiraWebhookCleanup(workerId: string) {
  const claim = await claimJiraJob(workerId, ["cleanup_webhook"]);
  if (!claim) return false;
  const scope = and(
    eq(pairing.id, claim.projectSyncId),
    eq(pairing.generation, claim.generation),
  );
  const [target] = await db.select().from(pairing).where(scope);
  const webhookId = claim.payload.webhookId;
  if (
    !target ||
    typeof webhookId !== "string" ||
    webhookId !== target.webhookId
  ) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }
  try {
    await deleteJiraPairingWebhook({ ...target, webhookId });
  } catch {
    const terminal = claim.attempts >= 5;
    const settled = await settleJiraJob(
      claim,
      terminal
        ? {
            state: "needs_review",
            lastErrorCode: "webhook_cleanup_unavailable",
          }
        : {
            state: "pending",
            runAt: new Date(Date.now() + 60_000 * claim.attempts),
            lastErrorCode: "webhook_cleanup_unavailable",
          },
    );
    if (settled && terminal)
      await publishEvent("project.updated", { projectId: target.projectId });
    return true;
  }
  const settled = await settleJiraJob(claim, { state: "done" }, async (tx) => {
    await tx
      .update(pairing)
      .set({ webhookId: null, webhookExpiresAt: null })
      .where(and(scope, eq(pairing.webhookId, webhookId)));
  });
  if (settled)
    await publishEvent("project.updated", { projectId: target.projectId });
  return true;
}
