import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { jiraTaskVisible } from "./task-visibility";
import { runJiraTaskAccessVerification } from "./verify-task-access-job";

const {
  jiraIssueLinkTable: link,
  jiraProjectSyncTable: pairing,
  jiraConnectionTable: connection,
  projectIssueProviderTable: owner,
  taskTable: task,
  jiraJobTable: job,
} = schema;

export async function requestJiraTaskAccess(input: {
  projectId: string;
  taskId: string;
  actorId: string;
}) {
  const { projectId, taskId, actorId } = input;
  const scope = and(
    eq(task.id, taskId),
    eq(task.projectId, projectId),
    eq(pairing.projectId, projectId),
    eq(pairing.state, "active"),
    eq(pairing.visibilityGate, "open"),
    eq(owner.provider, "jira"),
    eq(connection.state, "active"),
    isNotNull(pairing.approvedScopeHash),
    isNull(link.tombstonedAt),
  );
  const access = () =>
    db
      .select({
        pairingId: pairing.id,
        generation: pairing.generation,
        cloudId: pairing.cloudId,
        issueId: link.jiraIssueId,
        visible: sql<boolean>`${jiraTaskVisible(task.id, task.projectId)}`,
      })
      .from(task)
      .innerJoin(link, eq(link.taskId, task.id))
      .innerJoin(pairing, eq(pairing.id, link.projectSyncId))
      .innerJoin(owner, eq(owner.projectId, pairing.projectId))
      .innerJoin(connection, eq(connection.id, pairing.connectionId))
      .where(scope)
      .limit(1);
  const [target] = await access();
  if (!target) throw new HTTPException(404, { message: "Task not found" });
  if (target.visible) return { status: "visible" as const };

  const dedupeKey = JSON.stringify([
    "verify_task_access",
    target.pairingId,
    target.generation,
    target.issueId,
  ]);
  const payload = { taskId, issueId: target.issueId, actorId };
  const [requested] = await db
    .insert(job)
    .values({
      type: "verify_task_access",
      projectSyncId: target.pairingId,
      generation: target.generation,
      aggregateKey: JSON.stringify([target.cloudId, target.issueId]),
      dedupeKey,
      payload,
    })
    .onConflictDoUpdate({
      target: job.dedupeKey,
      set: {
        state: "pending",
        runAt: sql`(clock_timestamp() AT TIME ZONE 'utc')`,
        attempts: 0,
        payload,
        lastErrorCode: null,
      },
      setWhere: and(
        inArray(job.state, ["done", "failed"]),
        sql`${job.runAt} <= (clock_timestamp() AT TIME ZONE 'utc') - interval '30 seconds'`,
      ),
    })
    .returning({ id: job.id });
  if (requested)
    await runJiraTaskAccessVerification(randomUUID(), requested.id);

  const [current] = await access();
  if (current?.visible) return { status: "visible" as const };
  if (!current || current.generation !== target.generation)
    return { status: "unavailable" as const };
  const [verification] = await db
    .select({ id: job.id })
    .from(job)
    .where(
      and(
        eq(job.dedupeKey, dedupeKey),
        or(eq(job.state, "pending"), eq(job.state, "running")),
      ),
    );
  return {
    status: verification ? ("pending" as const) : ("unavailable" as const),
  };
}
