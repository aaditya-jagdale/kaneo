import type db from "../database";
import { jiraJobTable as job } from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraCreateVerification(
  tx: Transaction,
  input: {
    pairingId: string;
    cloudId: string;
    generation: number;
    bootstrap: boolean;
    taskId: string;
    issueId: string;
    createJobId: string;
    attemptedFields?: Record<string, string>;
  },
) {
  const {
    pairingId,
    cloudId,
    generation,
    bootstrap,
    taskId,
    issueId,
    createJobId,
    attemptedFields,
  } = input;
  const type = bootstrap ? "bootstrap_export_verify" : "verify_created_issue";
  await tx
    .insert(job)
    .values({
      type,
      generation,
      projectSyncId: pairingId,
      aggregateKey: JSON.stringify([cloudId, issueId]),
      dedupeKey: JSON.stringify([type, pairingId, generation, taskId]),
      payload: {
        taskId,
        issueId,
        ...(attemptedFields && { createJobId, attemptedFields }),
      },
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
