import type db from "../database";
import { jiraJobTable as job } from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraCommentRecovery(
  tx: Transaction,
  input: {
    pairingId: string;
    generation: number;
    aggregateKey: string;
    issueId: string;
    pushJobId: string;
    jiraCommentId?: string;
    deliveryId?: string;
  },
) {
  const {
    pairingId,
    generation,
    aggregateKey,
    issueId,
    pushJobId,
    jiraCommentId,
    deliveryId,
  } = input;
  await tx
    .insert(job)
    .values({
      projectSyncId: pairingId,
      generation,
      aggregateKey,
      type: "recover_comment_create",
      payload: { issueId, pushJobId, ...(jiraCommentId && { jiraCommentId }) },
      dedupeKey: JSON.stringify([
        "recover_comment_create",
        pushJobId,
        deliveryId ?? null,
      ]),
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
