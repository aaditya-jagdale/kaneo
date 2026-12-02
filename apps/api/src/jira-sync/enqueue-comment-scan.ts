import type db from "../database";
import { jiraJobTable as job } from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraCommentScan(
  tx: Transaction,
  input: {
    pairingId: string;
    generation: number;
    cloudId: string;
    issueId: string;
    bootstrap: boolean;
    sourceJobId: string;
    repairId?: string;
    knownOnly?: boolean;
  },
) {
  const {
    pairingId,
    generation,
    cloudId,
    issueId,
    bootstrap,
    sourceJobId,
    repairId,
    knownOnly,
  } = input;
  await tx
    .insert(job)
    .values({
      type: "scan_comments",
      projectSyncId: pairingId,
      generation,
      payload: {
        issueId,
        ...(bootstrap ? { bootstrapDrain: true } : {}),
        ...(repairId && { repairId }),
        ...(knownOnly && { knownAfterId: null }),
      },
      aggregateKey: JSON.stringify([cloudId, issueId]),
      dedupeKey: JSON.stringify([
        "scan_comments",
        pairingId,
        generation,
        issueId,
        bootstrap ? "bootstrap" : sourceJobId,
      ]),
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
