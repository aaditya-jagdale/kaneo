import { and, eq, sql } from "drizzle-orm";
import type db from "../database";
import { jiraJobTable as job } from "../database/schema";

export async function enqueueJiraWebhookRegistrationRecovery(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  original: { id: string; projectSyncId: string; generation: number },
) {
  await tx
    .insert(job)
    .values({
      projectSyncId: original.projectSyncId,
      generation: original.generation,
      type: "recover_webhook_registration",
      aggregateKey: JSON.stringify([
        "recover_webhook_registration",
        original.projectSyncId,
        original.generation,
      ]),
      payload: { registrationJobId: original.id },
      dedupeKey: JSON.stringify(["recover_webhook_registration", original.id]),
      runAt: new Date(Date.now() + 15_000),
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}

export async function retryJiraWebhookRegistrationCleanup(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  pairingId: string,
) {
  await tx
    .update(job)
    .set({
      state: "pending",
      runAt: new Date(),
      payload: sql`${job.payload} - 'checks'`,
    })
    .where(
      and(
        eq(job.projectSyncId, pairingId),
        eq(job.type, "recover_webhook_registration"),
        eq(job.state, "needs_review"),
      ),
    );
}
