import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type db from "../database";
import {
  columnTable,
  jiraIssueLinkTable,
  jiraProjectSyncTable,
  taskTable,
} from "../database/schema";
import { claimTaskNumber } from "../task/controllers/claim-task-numbers";
import { nextTaskPosition } from "../task/controllers/next-task-position";
import { applyJiraTaskLabels } from "./task-labels";
import { parseJiraDueDay } from "./issue-fields";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const pairing = jiraProjectSyncTable;
const link = jiraIssueLinkTable;

export async function persistImportedJiraIssue(
  tx: Transaction,
  input: {
    projectSyncId: string;
    projectId: string;
    cloudId: string;
    issueId: string;
    title: string;
    jiraStatusId: string;
    mappedColumnId?: string;
    dueDate?: string | null;
    description?: string | null;
    priority?: string;
    jiraPriorityId?: string | null;
    labels?: string;
    workspaceId?: string;
    jiraAssigneeId?: string | null;
    userId?: string | null;
  },
) {
  const {
    projectSyncId,
    projectId,
    cloudId,
    issueId,
    title,
    jiraStatusId,
    mappedColumnId,
    dueDate,
    description,
    priority,
    jiraPriorityId,
    labels,
    workspaceId,
    jiraAssigneeId,
    userId,
  } = input;
  // Different boards on one Jira site may include the same issue.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["jira-issue-link", cloudId, issueId])}, 0))`,
  );

  const [existing] = await tx
    .select({ taskId: link.taskId, tombstonedAt: link.tombstonedAt })
    .from(link)
    .where(
      and(eq(link.projectSyncId, projectSyncId), eq(link.jiraIssueId, issueId)),
    );
  if (existing) {
    if (existing.tombstonedAt) return { outcome: "tombstoned" } as const;
    return { outcome: "existing", taskId: existing.taskId } as const;
  }

  const [overlap] = await tx
    .select({ id: link.id })
    .from(link)
    .innerJoin(pairing, eq(pairing.id, link.projectSyncId))
    .where(
      and(
        eq(pairing.cloudId, cloudId),
        eq(link.jiraIssueId, issueId),
        ne(pairing.state, "disconnected"),
        isNull(link.tombstonedAt),
      ),
    )
    .limit(1);
  if (overlap) return { outcome: "overlap" } as const;

  const number = await claimTaskNumber(projectId, tx);
  const columnOrder = mappedColumnId
    ? sql`case when ${columnTable.id} = ${mappedColumnId} then 0 else 1 end`
    : asc(columnTable.position);
  const [column] = await tx
    .select({ id: columnTable.id, slug: columnTable.slug })
    .from(columnTable)
    .where(eq(columnTable.projectId, projectId))
    .orderBy(columnOrder, asc(columnTable.position), asc(columnTable.id))
    .limit(1);
  const status = column?.slug ?? "to-do";
  const columnId = column?.id ?? null;
  const position = await nextTaskPosition(tx, projectId, status, columnId);
  const [task] = await tx
    .insert(taskTable)
    .values({
      projectId,
      title,
      status,
      columnId,
      position,
      number,
      priority: priority ?? "no-priority",
      dueDate: parseJiraDueDay(dueDate),
      description,
      userId,
    })
    .returning({ id: taskTable.id });
  if (workspaceId && labels !== undefined)
    await applyJiraTaskLabels(
      tx,
      { taskId: task!.id, workspaceId },
      "[]",
      labels,
    );
  await tx.insert(link).values({
    projectSyncId,
    taskId: task!.id,
    jiraIssueId: issueId,
    snapshot: {
      title,
      statusId: jiraStatusId,
      ...(dueDate !== undefined && { dueDate }),
      ...(description !== undefined && { description }),
      ...(labels !== undefined && { labels }),
      ...(jiraAssigneeId !== undefined && { assignee: jiraAssigneeId }),
      ...(jiraPriorityId !== undefined && { priority: jiraPriorityId }),
    },
  });
  return { outcome: "created", taskId: task!.id } as const;
}
