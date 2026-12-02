import { jiraStatusMapping } from "./status-mapping";
import { jiraAssignees } from "./assignee-mapping";
import { jiraPriorityMapping } from "./priority-mapping";
import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { getJiraAccessToken } from "./access-token";
import { readJiraBoardIssuePage } from "./read-board-issue-page";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraCreatePriorities } from "./issue-priority-metadata";
import { kaneoPriorities } from "./priority-mapping";

const pairing = schema.jiraProjectSyncTable;
const task = schema.taskTable;
const link = schema.jiraIssueLinkTable;
const column = schema.columnTable;
const job = schema.jiraJobTable;

export async function previewJiraBootstrap(input: {
  projectId: string;
  pairingId: string;
  nextPageToken?: string;
  afterTaskId?: string;
}) {
  const [target] = await db
    .select()
    .from(pairing)
    .where(
      and(
        eq(pairing.id, input.pairingId),
        eq(pairing.projectId, input.projectId),
        inArray(pairing.state, ["bootstrapping", "paused"]),
      ),
    );
  if (!target)
    throw new HTTPException(404, { message: "Pending Jira pairing not found" });

  const accessToken = await getJiraAccessToken(
    target.connectionId,
    target.workspaceId,
  );
  const previouslyActivated = (
    target.bootstrapCheckpoint as { activatedAt?: string } | null
  )?.activatedAt;
  const [jira, local, kaneoColumns] = await Promise.all([
    readJiraBoardIssuePage({
      cloudId: target.cloudId,
      boardId: target.jiraBoardId,
      accessToken,
      nextPageToken: input.nextPageToken,
    }),
    db
      .select({ id: task.id, title: task.title })
      .from(task)
      .where(
        and(
          eq(task.projectId, input.projectId),
          input.afterTaskId ? gt(task.id, input.afterTaskId) : undefined,
          target.state === "paused" && previouslyActivated
            ? exists(
                db
                  .select({ id: job.id })
                  .from(job)
                  .where(
                    and(
                      eq(job.projectSyncId, target.id),
                      eq(job.type, "create_issue"),
                      sql`${job.payload}->>'taskId' = ${task.id}`,
                      or(
                        inArray(job.state, ["pending", "running"]),
                        and(
                          eq(job.state, "needs_review"),
                          eq(job.lastErrorCode, "create_issue_scope_changed"),
                        ),
                      ),
                    ),
                  ),
              )
            : undefined,
          notExists(
            db
              .select({ id: link.id })
              .from(link)
              .where(eq(link.taskId, task.id)),
          ),
        ),
      )
      .orderBy(asc(task.id))
      .limit(21),
    db
      .select({ id: column.id, name: column.name })
      .from(column)
      .where(eq(column.projectId, input.projectId))
      .orderBy(asc(column.position), asc(column.id)),
  ]);
  const scope = await readJiraBoardScope(target, accessToken);
  const jiraPriorities = await readJiraCreatePriorities({
    ...target,
    accessToken,
  });
  const [current] = await db
    .select({ id: pairing.id })
    .from(pairing)
    .where(
      and(
        eq(pairing.id, target.id),
        eq(pairing.generation, target.generation),
        eq(pairing.state, target.state),
      ),
    );
  if (!current)
    throw new HTTPException(409, {
      message: "Jira pairing changed during preview",
    });
  return {
    ...jira,
    scopeHash: scope.hash,
    ...(target.state === "paused" && {
      savedStatusMapping: Object.fromEntries(
        Object.entries(
          jiraStatusMapping.safeParse(target.statusMapping).data ?? {},
        ).filter(
          ([statusId, columnId]) =>
            scope.jiraStatuses.some(({ id }) => id === statusId) &&
            kaneoColumns.some(({ id }) => id === columnId),
        ),
      ),
      savedPriorityMapping: Object.fromEntries(
        Object.entries(
          jiraPriorityMapping.safeParse(
            (target.fieldMapping as { priority?: unknown } | null)?.priority,
          ).data ?? {},
        ).filter(([priorityId]) =>
          jiraPriorities.some(({ id }) => id === priorityId),
        ),
      ),
      savedAssigneeMapping: jiraAssignees(target.fieldMapping),
    }),
    jiraStatuses: scope.jiraStatuses,
    kaneoColumns,
    jiraPriorities,
    kaneoPriorities: kaneoPriorities.options,
    tasks: local.slice(0, 20),
    nextTaskId: local.length === 21 ? local[19]!.id : null,
  };
}
