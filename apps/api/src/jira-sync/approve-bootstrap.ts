import { recordAdminAction } from "../admin/audit/record-admin-action";
import { publishEvent } from "../events";
import { resetJiraPairingVisibility } from "./reset-pairing-visibility";
import { carryJiraJobsIntoResume } from "./resume-pairing-jobs";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import {
  jiraAssigneeMapping,
  kaneoAssignableMembers,
} from "./assignee-mapping";
import { getJiraAccessToken } from "./access-token";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraCreatePriorities } from "./issue-priority-metadata";
import { assertJiraAssignableAccounts } from "./jira-assignable-accounts";
import { jiraPriorityMapping } from "./priority-mapping";
import { jiraStatusMapping } from "./status-mapping";

const pairing = schema.jiraProjectSyncTable;
const connection = schema.jiraConnectionTable;
const owner = schema.projectIssueProviderTable;
const job = schema.jiraJobTable;

export async function approveJiraBootstrap(input: {
  projectId: string;
  pairingId: string;
  approvedBy: string;
  scopeHash: string;
  statusMapping?: Record<string, string>;
  assigneeMapping?: Record<string, string>;
  priorityMapping?: Record<string, string>;
}) {
  const { projectId, pairingId, approvedBy, scopeHash } = input;
  const requested = jiraStatusMapping.safeParse(input.statusMapping ?? {});
  if (!requested.success)
    throw new HTTPException(400, { message: "Invalid Jira status mapping" });
  const mapping = requested.data;
  const priorities = jiraPriorityMapping.safeParse(input.priorityMapping ?? {});
  if (!priorities.success)
    throw new HTTPException(400, { message: "Invalid Jira priority mapping" });
  const assignees = jiraAssigneeMapping.safeParse(input.assigneeMapping ?? {});
  if (!assignees.success)
    throw new HTTPException(400, { message: "Invalid Jira assignee mapping" });
  const columnIds = Object.values(mapping);
  const ready = and(
    eq(pairing.id, pairingId),
    eq(pairing.projectId, projectId),
    inArray(pairing.state, ["bootstrapping", "paused"]),
  );
  const [pending] = await db.select().from(pairing).where(ready);
  if (!pending)
    throw new HTTPException(409, {
      message: "Jira pairing is not ready for approval",
    });
  const resuming = pending.state === "paused";
  if (resuming && pending.webhookId)
    throw new HTTPException(409, {
      message: "Finish Jira webhook cleanup before resuming",
    });
  if (!pending.approvedAt || resuming) {
    const token = await getJiraAccessToken(
      pending.connectionId,
      pending.workspaceId,
    );
    const scope = await readJiraBoardScope(pending, token);
    if (scope.hash !== scopeHash)
      throw new HTTPException(409, {
        message:
          "Jira board scope changed. Refresh the preview and approve again.",
      });
    const boardStatuses = new Set(scope.jiraStatuses.map(({ id }) => id));
    if (Object.keys(mapping).some((id) => !boardStatuses.has(id)))
      throw new HTTPException(400, {
        message: "Select a status on the Jira board",
      });
    await assertJiraAssignableAccounts(
      pending,
      token,
      Object.keys(assignees.data),
    );
    if (Object.keys(priorities.data).length) {
      const allowed = new Set(
        (
          await readJiraCreatePriorities({ ...pending, accessToken: token })
        ).map(({ id }) => id),
      );
      if (Object.keys(priorities.data).some((id) => !allowed.has(id)))
        throw new HTTPException(400, {
          message: "Select a priority allowed for the Jira issue type",
        });
    }
  }
  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: pairing.id,
        generation: pairing.generation,
        approvedAt: pairing.approvedAt,
        approvedScopeHash: pairing.approvedScopeHash,
        statusMapping: pairing.statusMapping,
        workspaceId: pairing.workspaceId,
        assigneeMapping: sql<Record<
          string,
          string
        > | null>`${pairing.fieldMapping}->'assignee'`,
        priorityMapping: sql<Record<
          string,
          unknown
        > | null>`${pairing.fieldMapping}->'priority'`,
      })
      .from(pairing)
      .innerJoin(connection, eq(connection.id, pairing.connectionId))
      .innerJoin(owner, eq(owner.projectId, pairing.projectId))
      .where(
        and(
          ready,
          eq(pairing.state, pending.state),
          resuming ? isNull(pairing.webhookId) : undefined,
          eq(pairing.generation, pending.generation),
          eq(connection.state, "active"),
          eq(owner.provider, "jira"),
        ),
      )
      .for("no key update", { of: pairing });

    if (
      !target ||
      (!resuming &&
        target.approvedAt &&
        (target.approvedScopeHash !== scopeHash ||
          JSON.stringify(
            Object.entries(
              target.statusMapping as Record<string, unknown>,
            ).sort(),
          ) !== JSON.stringify(Object.entries(mapping).sort()) ||
          JSON.stringify(
            Object.entries(target.priorityMapping ?? {}).sort(),
          ) !== JSON.stringify(Object.entries(priorities.data).sort()) ||
          JSON.stringify(
            Object.entries(target.assigneeMapping ?? {}).sort(),
          ) !== JSON.stringify(Object.entries(assignees.data).sort())))
    )
      throw new HTTPException(409, {
        message: "Jira pairing is not ready for approval",
      });
    const generation = target.generation + (resuming ? 1 : 0);
    if (!target.approvedAt || resuming) {
      const members = Object.values(assignees.data);
      if (
        (
          await kaneoAssignableMembers(
            tx,
            { projectId, workspaceId: target.workspaceId },
            members,
          )
        ).size !== members.length
      )
        throw new HTTPException(400, {
          message: "Select Kaneo workspace members with access to this project",
        });
      if (columnIds.length) {
        const column = schema.columnTable;
        const columns = await tx
          .select({ id: column.id })
          .from(column)
          .where(
            and(eq(column.projectId, projectId), inArray(column.id, columnIds)),
          )
          .for("key share", { of: column });
        if (columns.length !== columnIds.length)
          throw new HTTPException(400, {
            message: "Select columns on the Kaneo board",
          });
      }
      await tx
        .update(pairing)
        .set({
          ...(resuming && {
            state: "bootstrapping" as const,
            visibilityGate: "quarantined" as const,
            generation,
            webhookGeneration: sql`${pairing.webhookGeneration} + 1`,
            bootstrapCheckpoint: sql`case
              when ${pairing.bootstrapCheckpoint}->>'activatedAt' is not null
                then jsonb_build_object('resume', true, 'resumeGeneration', ${generation}::int,
                  'activatedAt', ${pairing.bootstrapCheckpoint}->'activatedAt')
              else jsonb_build_object('restart', true, 'resumeGeneration', ${generation}::int) end`,
            lastWebhookAt: null,
          }),
          approvedBy,
          approvedAt: sql`(clock_timestamp() AT TIME ZONE 'utc')`,
          approvedScopeHash: scopeHash,
          statusMapping: mapping,
          fieldMapping: sql`${pairing.fieldMapping} || jsonb_build_object('priority', ${JSON.stringify(priorities.data)}::jsonb, 'assignee', ${JSON.stringify(assignees.data)}::jsonb)`,
        })
        .where(eq(pairing.id, target.id));
      if (resuming) {
        await resetJiraPairingVisibility(tx, pairingId);
        await carryJiraJobsIntoResume(tx, pairingId, generation);
      }
      await recordAdminAction(
        {
          actorUserId: approvedBy,
          action: resuming ? "jira.resume_approved" : "jira.bootstrap_approved",
          targetType: "project",
          targetId: projectId,
          metadata: { workspaceId: target.workspaceId, pairingId, generation },
        },
        tx,
      );
    }
    await tx
      .insert(job)
      .values({
        projectSyncId: target.id,
        generation,
        type: "register_webhook",
        aggregateKey: JSON.stringify([
          "register_webhook",
          target.id,
          generation,
        ]),
        dedupeKey: JSON.stringify(["register_webhook", target.id, generation]),
      })
      .onConflictDoNothing({ target: job.dedupeKey });
  });
  if (resuming) await publishEvent("project.updated", { projectId });
}
