import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type db from "../database";
import { labelTable as label } from "../database/schema";
import {
  canonicalJiraLabels,
  jiraLabelsFromKaneo,
  jiraManagedLabelName,
} from "./label-names";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function jiraTaskLabelNames(workspaceId: string) {
  // Alias the subquery so a caller can safely select from or join the label table.
  return sql<string[]>`array(select jira_label.name from label as jira_label
    where jira_label.task_id = "task"."id" and jira_label.workspace_id = ${workspaceId})`;
}

export async function readKaneoJiraLabels(
  tx: Pick<Transaction, "select">,
  taskId: string,
  workspaceId: string,
) {
  const rows = await tx
    .select({ name: label.name })
    .from(label)
    .where(and(eq(label.taskId, taskId), eq(label.workspaceId, workspaceId)));
  return canonicalJiraLabels(jiraLabelsFromKaneo(rows.map(({ name }) => name)));
}

export async function applyJiraTaskLabels(
  tx: Transaction,
  target: { taskId: string; workspaceId: string },
  previous: string,
  next: string,
  allowRemovals = true,
) {
  const current = new Set<string>(JSON.parse(previous));
  const desired = new Set<string>(JSON.parse(next));
  const add = [...desired]
    .filter((name) => !current.has(name))
    .flatMap((label) => jiraManagedLabelName(label) ?? []);
  const remove = allowRemovals
    ? [...current]
        .filter((name) => !desired.has(name))
        .flatMap((label) => jiraManagedLabelName(label) ?? [])
    : [];
  if (remove.length)
    await tx
      .delete(label)
      .where(
        and(
          eq(label.taskId, target.taskId),
          eq(label.workspaceId, target.workspaceId),
          inArray(label.name, remove),
        ),
      );
  if (add.length) {
    const roots = await tx
      .select({
        name: label.name,
        color: label.color,
        deletionStartedAt: label.deletionStartedAt,
      })
      .from(label)
      .where(
        and(
          isNull(label.taskId),
          eq(label.workspaceId, target.workspaceId),
          inArray(label.name, add),
        ),
      );
    const byName = new Map(roots.map((root) => [root.name, root]));
    const entries = add
      .filter((name) => !byName.get(name)?.deletionStartedAt)
      .map((name) => ({
        ...target,
        name,
        color: byName.get(name)?.color ?? "#64748b",
      }));
    if (entries.length)
      await tx
        .insert(label)
        .values(entries)
        .onConflictDoNothing({ target: [label.taskId, label.name] });
  }
  return remove.length > 0 || add.length > 0;
}
