import { jiraTaskVisible } from "../../jira-sync/task-visibility";
import { and, eq, like, or, asc } from "drizzle-orm";
import db from "../../database";
import { taskTable } from "../../database/schema";
import { findDocument } from "./find-document";
import { referencesDocument } from "./document-links";

export async function getLinkedTasks(
  projectId: string,
  documentId: string,
  page: number,
) {
  const document = await findDocument(projectId, documentId);
  // Description references remain the source of truth across every task writer.
  // shortcut: project-scoped text scan; index document references if large projects make this slow.
  const candidates = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      status: taskTable.status,
      description: taskTable.description,
    })
    .from(taskTable)
    .where(
      and(
        eq(taskTable.projectId, projectId),
        jiraTaskVisible(taskTable.id, taskTable.projectId),
        or(
          document.taskId ? eq(taskTable.id, document.taskId) : undefined,
          like(
            taskTable.description,
            `%${documentId.replace(/[\\%_]/g, "\\$&")}%`,
          ),
        ),
      ),
    )
    .orderBy(asc(taskTable.createdAt), asc(taskTable.id));
  const linked = candidates.filter(
    (task) =>
      task.id === document.taskId ||
      referencesDocument(task.description, projectId, documentId),
  );
  return {
    tasks: linked
      .slice((page - 1) * 100, page * 100)
      .map(({ description: _, ...task }) => ({
        ...task,
        projectId,
        workspaceId: document.workspaceId,
      })),
    nextPage: linked.length > page * 100 ? page + 1 : null,
  };
}
