import { and, eq, inArray } from "drizzle-orm";
import type db from "../database";
import {
  jiraJobTable as job,
  jiraProjectSyncTable as pairing,
  projectIssueProviderTable as owner,
} from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraIssueCreate(
  tx: Transaction,
  task: { id: string; projectId: string },
) {
  const [target] = await tx
    .select({
      id: pairing.id,
      generation: pairing.generation,
    })
    .from(owner)
    .innerJoin(pairing, eq(pairing.projectId, owner.projectId))
    .where(
      and(
        eq(owner.projectId, task.projectId),
        eq(owner.provider, "jira"),
        inArray(pairing.state, ["active", "bootstrapping", "paused"]),
      ),
    );
  if (!target) return;
  await tx
    .insert(job)
    .values({
      type: "create_issue",
      projectSyncId: target.id,
      generation: target.generation,
      aggregateKey: JSON.stringify(["kaneo-task", task.id]),
      dedupeKey: JSON.stringify([
        "create_issue",
        target.id,
        target.generation,
        task.id,
      ]),
      payload: { taskId: task.id },
      operationState: "prepared",
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
