import { and, eq, inArray, isNull } from "drizzle-orm";
import type db from "../database";
import {
  jiraIssueLinkTable as link,
  jiraJobTable as job,
  jiraProjectSyncTable as pairing,
  projectIssueProviderTable as owner,
  taskTable as task,
} from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraCommentPush(
  tx: Transaction,
  taskId: string,
  commentId: string,
) {
  const [target] = await tx
    .select({
      pairingId: pairing.id,
      generation: pairing.generation,
      cloudId: pairing.cloudId,
      issueId: link.jiraIssueId,
    })
    .from(task)
    .innerJoin(owner, eq(owner.projectId, task.projectId))
    .innerJoin(pairing, eq(pairing.projectId, task.projectId))
    .leftJoin(
      link,
      and(
        eq(link.projectSyncId, pairing.id),
        eq(link.taskId, taskId),
        isNull(link.tombstonedAt),
      ),
    )
    .where(
      and(
        eq(task.id, taskId),
        eq(owner.provider, "jira"),
        inArray(pairing.state, ["bootstrapping", "active", "paused"]),
      ),
    );
  if (!target) return;
  await tx
    .insert(job)
    .values({
      type: "push_comment",
      projectSyncId: target.pairingId,
      generation: target.generation,
      aggregateKey: JSON.stringify(
        target.issueId
          ? [target.cloudId, target.issueId]
          : ["kaneo-task", taskId],
      ),
      dedupeKey: JSON.stringify([
        "push_comment",
        target.pairingId,
        target.generation,
        commentId,
      ]),
      payload: {
        taskId,
        commentId,
        ...(target.issueId && { issueId: target.issueId }),
      },
      operationState: "prepared",
    })
    .onConflictDoNothing({ target: job.dedupeKey });
}
