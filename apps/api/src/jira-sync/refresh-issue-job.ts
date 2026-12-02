import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import {
  publishTaskMutation,
  recordTaskMutation,
} from "../task/controllers/task-mutation-effects";
import { mappedKaneoAssignee } from "./assignee-mapping";
import { readRetiredIssueCreate } from "./retired-issue-create";
import { settleLateJiraCreate } from "./record-late-create";
import { getJiraAccessToken } from "./access-token";
import { readJiraIssueForSync } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { enqueueJiraCommentScan } from "./enqueue-comment-scan";
import {
  jiraIssueFields,
  jiraLocalField,
  jiraValueToTaskChange,
} from "./issue-fields";
import { persistImportedJiraIssue } from "./persist-imported-issue";
import { taskPriorityForJira } from "./priority-mapping";
import { mappedJiraStatusChange } from "./mapped-status-change";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { type JiraClaim, settleJiraJob } from "./settle-job";
import { unresolvedCreateMayOwnIssue } from "./unresolved-issue-creates";
import { applyJiraTaskLabels, readKaneoJiraLabels } from "./task-labels";
import { jiraMappedColumn } from "./status-mapping";

const link = schema.jiraIssueLinkTable;
const task = schema.taskTable;
const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const project = schema.projectTable;
class UnresolvedCreate extends Error {}

function deferUnlinkedIssue(claim: JiraClaim & { attempts: number }) {
  return settleJiraJob(
    claim,
    claim.payload.repairId && claim.attempts >= 5
      ? {
          state: "needs_review",
          lastErrorCode: "refresh_issue_waiting_for_create",
        }
      : {
          state: "pending",
          lastErrorCode: "refresh_issue_waiting_for_create",
          runAt: new Date(Date.now() + 30_000),
        },
  );
}

export async function runJiraIssueRefresh(workerId: string) {
  const claim = await claimJiraJob(workerId, ["refresh_issue"]);
  if (!claim) return false;
  const issueId = claim.payload.issueId;
  const repairId =
    typeof claim.payload.repairId === "string"
      ? claim.payload.repairId
      : undefined;
  if (typeof issueId !== "string" || !/^[1-9]\d{0,19}$/.test(issueId)) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "refresh_issue_id_invalid",
    });
    return true;
  }

  const target = await readJiraRefreshTarget(claim);
  if (!target) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "refresh_issue_pairing_unavailable",
    });
    return true;
  }
  const { id, cloudId, jiraBoardId, projectId, workspaceId, connectionId } =
    target;
  const publish = target.state === "active";
  const scope = and(
    eq(link.projectSyncId, id),
    eq(link.jiraIssueId, issueId),
    isNull(link.tombstonedAt),
  );
  const [beforeRead] = await db
    .select({ fields: link.fieldRevisions })
    .from(link)
    .where(scope);
  if (
    !beforeRead &&
    (await unresolvedCreateMayOwnIssue(db, id, cloudId, issueId))
  ) {
    await deferUnlinkedIssue(claim);
    return true;
  }

  let retiredId: string | undefined;
  let issue: Awaited<ReturnType<typeof readJiraIssueForSync>> | undefined;
  try {
    const accessToken = await getJiraAccessToken(connectionId, workspaceId);
    const scope = await readJiraBoardScope(target, accessToken);
    if (scope.hash !== target.approvedScopeHash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
    issue = await readJiraIssueForSync({
      cloudId,
      boardId: jiraBoardId,
      issueId,
      accessToken,
    });
    if (issue.visible && !beforeRead)
      retiredId = await readRetiredIssueCreate({
        cloudId,
        issueId,
        accessToken,
      });
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const settled = await settleJiraJob(
        claim,
        {
          state: "needs_review",
          lastErrorCode: "refresh_issue_scope_unverified",
        },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused", visibilityGate: "quarantined" })
            .where(eq(pairing.id, id));
        },
      );
      if (settled)
        await publishEvent("jira.project_quarantined", { projectId });
      return true;
    }
    issue = undefined;
    // Until Jira can confirm access again, the cached task must stay hidden.
  }

  if (!issue?.visible) {
    const evidence =
      issue?.reason === "membership_unverified" ? issue.evidence : undefined;
    const deleted =
      claim.payload.event === "jira:issue_deleted" &&
      evidence === "issue_not_found";
    const visibility =
      deleted || evidence === "outside_board" || issue?.reason === "restricted"
        ? "hidden"
        : "unknown";
    let hiddenTaskIds: string[] = [];
    const settled = await settleJiraJob(
      claim,
      issue
        ? { state: "done" }
        : repairId && claim.attempts >= 5
          ? {
              state: "needs_review",
              lastErrorCode: "refresh_issue_unavailable",
            }
          : {
              state: "pending",
              lastErrorCode: "refresh_issue_unavailable",
              runAt: new Date(Date.now() + 30_000),
            },
      async (tx) => {
        const hidden = await tx
          .update(link)
          .set({
            visibility,
            verifiedAt: null,
            ...(deleted && { tombstonedAt: new Date() }),
          })
          .where(
            and(
              scope,
              deleted
                ? undefined
                : or(
                    ne(link.visibility, visibility),
                    isNotNull(link.verifiedAt),
                  ),
            ),
          )
          .returning({ taskId: link.taskId });
        hiddenTaskIds = hidden.map(({ taskId }) => taskId);
        if (hiddenTaskIds.length)
          await recordAdminAction(
            {
              actorUserId: null,
              action: deleted
                ? "jira.issue_deleted"
                : "jira.issue_visibility_lost",
              targetType: "project",
              targetId: projectId,
              metadata: {
                pairingId: id,
                taskId: hiddenTaskIds[0],
                reason: evidence ?? issue?.reason ?? "unavailable",
              },
            },
            tx,
          );
      },
    );
    if (settled && publish && hiddenTaskIds.length)
      await publishEvent("jira.visibility_expired", {
        projectId,
        hiddenTaskIds,
      });
    return true;
  }

  if (retiredId) {
    await settleLateJiraCreate(claim, {
      originalId: retiredId,
      candidateId: issueId,
      kind: "issue",
    });
    return true;
  }
  const { title, statusId, dueDate, description } = issue;
  const columnId = jiraMappedColumn(target.statusMapping, statusId);
  let labelsChanged = false;
  let changed: { taskId: string; created: boolean } | undefined;
  let move:
    | {
        taskId: string;
        title: string;
        before: { status: string; columnId: string | null };
        after: { status: string; columnId: string };
      }
    | undefined;
  const settled = await settleJiraJob(claim, { state: "done" }, async (tx) => {
    if (await unresolvedCreateMayOwnIssue(tx, id, cloudId, issueId))
      throw new UnresolvedCreate();
    const [unresolvedExport] = await tx
      .select({ id: job.id })
      .from(job)
      .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
      .where(
        and(
          eq(pairing.cloudId, cloudId),
          ne(pairing.state, "disconnected"),
          inArray(job.type, [
            "bootstrap_export_verify",
            "verify_created_issue",
          ]),
          ne(job.state, "done"),
          sql`${job.payload}->>'issueId' = ${issueId}`,
        ),
      )
      .limit(1);
    if (unresolvedExport) return;
    if (columnId)
      await tx
        .select({ id: project.id })
        .from(project)
        .where(eq(project.id, projectId))
        .for("update", { of: project });
    const assignee = await mappedKaneoAssignee(tx, target, issue.assignee);
    const result = await persistImportedJiraIssue(tx, {
      projectSyncId: id,
      projectId,
      cloudId,
      issueId,
      title,
      dueDate,
      description,
      workspaceId,
      labels: issue.labels,
      jiraAssigneeId: issue.assignee,
      userId: assignee,
      jiraPriorityId: issue.priority,
      priority: taskPriorityForJira(target.fieldMapping, issue.priority),
      jiraStatusId: statusId,
      mappedColumnId: columnId,
    });
    if (result.outcome === "overlap" || result.outcome === "tombstoned") return;
    await tx
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.id, result.taskId), eq(task.projectId, projectId)))
      .for("update", { of: task });
    const [current] = await tx
      .select({
        title: task.title,
        userId: task.userId,
        priority: task.priority,
        status: task.status,
        columnId: task.columnId,
        dueDate: task.dueDate,
        description:
          description === undefined ? sql<null>`null` : task.description,
        snapshot: link.snapshot,
        fields: link.fieldRevisions,
      })
      .from(link)
      .innerJoin(task, eq(task.id, link.taskId))
      .where(and(scope, eq(task.projectId, projectId)));
    if (!current) return;

    const snapshot = { ...current.snapshot };
    if (current.fields.status === beforeRead?.fields.status) {
      if (snapshot.statusId !== statusId) {
        const statusChange = await mappedJiraStatusChange(
          tx,
          projectId,
          columnId,
          current,
        );
        if (statusChange) {
          await tx
            .update(task)
            .set(statusChange)
            .where(eq(task.id, result.taskId));
          move = {
            taskId: result.taskId,
            title,
            before: current,
            after: statusChange,
          };
        }
      }
      snapshot.statusId = statusId;
    }
    let changes: Partial<
      Pick<
        typeof task.$inferInsert,
        "title" | "dueDate" | "description" | "priority" | "userId"
      >
    > = {};
    for (const field of jiraIssueFields) {
      const observed = issue[field];
      if (
        observed === undefined ||
        current.fields[field] !== beforeRead?.fields[field]
      )
        continue;
      if (field === "labels") {
        if (
          typeof observed === "string" &&
          observed !== current.snapshot.labels
        ) {
          labelsChanged = await applyJiraTaskLabels(
            tx,
            { taskId: result.taskId, workspaceId },
            await readKaneoJiraLabels(tx, result.taskId, workspaceId),
            observed,
            current.snapshot.labels !== undefined,
          );
          snapshot.labels = observed;
        }
        continue;
      }
      let previous: string | null;
      try {
        previous = jiraLocalField(current, field, target.fieldMapping);
      } catch {
        // Unsupported local content needs to remain intact for manual review.
        continue;
      }
      if (observed !== current.snapshot[field] && observed !== previous)
        changes = {
          ...changes,
          ...(field === "assignee"
            ? assignee !== undefined &&
              current.userId !== assignee && { userId: assignee }
            : jiraValueToTaskChange(field, observed, target.fieldMapping)),
        };
      snapshot[field] = observed;
    }
    if (Object.keys(changes).length) {
      await tx.update(task).set(changes).where(eq(task.id, result.taskId));
      await recordTaskMutation(
        tx,
        { id: result.taskId, projectId, ...current },
        changes,
        undefined,
        "jira",
      );
    }
    await tx
      .update(link)
      .set({
        snapshot,
        visibility: "ok",
        verifiedAt: new Date(),
      })
      .where(scope);
    changed = { taskId: result.taskId, created: result.outcome === "created" };
    if (changed.created && issue.labels !== undefined && issue.labels !== "[]")
      labelsChanged = true;
    if (changed.created || claim.payload.bootstrapDrain === true || repairId) {
      await enqueueJiraCommentScan(tx, {
        pairingId: id,
        generation: claim.generation,
        cloudId,
        issueId,
        bootstrap: !publish,
        sourceJobId: claim.id,
        repairId,
      });
    }
  }).catch(async (error: unknown) => {
    if (!(error instanceof UnresolvedCreate)) throw error;
    await deferUnlinkedIssue(claim);
    return false;
  });
  if (settled && publish && changed)
    await publishEvent(changed.created ? "task.created" : "task.updated", {
      projectId,
      taskId: changed.taskId,
      origin: "jira",
    });
  if (settled && publish && changed && labelsChanged)
    await publishEvent("task.labels_updated", {
      projectId,
      workspaceId,
      taskId: changed.taskId,
      origin: "jira",
    });
  if (settled && publish && move)
    await publishTaskMutation(
      move.before,
      {
        ...move.after,
        id: move.taskId,
        projectId,
        title: move.title,
      },
      undefined,
      { fields: ["status"], origin: "jira" },
    );
  return true;
}
