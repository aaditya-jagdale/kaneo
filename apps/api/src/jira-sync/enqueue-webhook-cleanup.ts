import type db from "../database";
import { jiraJobTable as job } from "../database/schema";

export async function enqueueJiraWebhookCleanup(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  target: { id: string; generation: number; webhookId: string | null },
) {
  if (!target.webhookId) return;
  await tx
    .insert(job)
    .values({
      projectSyncId: target.id,
      generation: target.generation,
      type: "cleanup_webhook",
      aggregateKey: JSON.stringify(["webhook_cleanup", target.id]),
      payload: { webhookId: target.webhookId },
      dedupeKey: JSON.stringify([
        "cleanup_webhook",
        target.id,
        target.generation,
        target.webhookId,
      ]),
      runAt: new Date(Date.now() + 30_000),
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
