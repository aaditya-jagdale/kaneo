import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { recordTaskMutation } from "../task/controllers/task-mutation-effects";
import {
  jiraAssignees,
  kaneoAssignableMembers,
  mappedKaneoAssignee,
} from "./assignee-mapping";
import { getJiraAccessToken } from "./access-token";
import { readJiraIssueForSync } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { jiraIssueAllowsPriority } from "./issue-priority-metadata";
import {
  jiraFieldKeys,
  jiraIssueFields,
  jiraLocalField,
  jiraValueToTaskChange,
} from "./issue-fields";
import { jiraLabelDelta } from "./label-names";
import { applyJiraTaskLabels, readKaneoJiraLabels } from "./task-labels";
import { markdownToJiraAdf } from "./markdown-to-adf";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import {
  writeJiraIssueFields,
  writeJiraIssueMutation,
} from "./write-jira-issue-fields";

const payload = z.object({
  taskId: z.string().min(1).max(64),
  issueId: z.string().regex(/^[1-9]\d{0,19}$/),
  field: z.enum(jiraIssueFields),
  revision: z.string().regex(/^[1-9]\d{0,19}$/),
});
const link = schema.jiraIssueLinkTable;
const pairing = schema.jiraProjectSyncTable;
const task = schema.taskTable;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function runJiraIssuePush(workerId: string) {
  const claim = await claimJiraJob(workerId, ["push_issue"]);
  if (!claim) return false;
  const intent = payload.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!intent.success || !target || target.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "push_issue_invalid_scope",
    });
    return true;
  }
  const { taskId, issueId, revision, field } = intent.data;
  const projectId = target.projectId;
  const local = (source: typeof db | Transaction) =>
    source
      .select({
        id: link.id,
        title: task.title,
        userId: task.userId,
        priority: task.priority,
        dueDate: task.dueDate,
        description:
          field === "description" ? task.description : sql<null>`null`,
        fields: link.fieldRevisions,
        snapshot: link.snapshot,
      })
      .from(link)
      .innerJoin(task, eq(task.id, link.taskId))
      .where(
        and(
          eq(link.projectSyncId, target.id),
          eq(link.taskId, taskId),
          eq(link.jiraIssueId, issueId),
          eq(task.projectId, projectId),
          isNull(link.tombstonedAt),
        ),
      );
  const lockAndReadLocal = async (tx: Transaction) => {
    await tx
      .select({ id: task.id })
      .from(task)
      .where(eq(task.id, taskId))
      .for("update");
    return (await local(tx))[0];
  };
  const [before] = await local(db);
  if (before?.fields[field] !== revision) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }
  let beforeValue: string | null;
  try {
    beforeValue =
      field === "labels"
        ? await readKaneoJiraLabels(db, taskId, target.workspaceId)
        : jiraLocalField(before, field, target.fieldMapping);
  } catch {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "push_issue_field_unsupported",
    });
    return true;
  }
  const assignees = jiraAssignees(target.fieldMapping);
  if (
    (field === "priority" && !beforeValue) ||
    (field === "assignee" &&
      (!Object.keys(assignees).length || (before.userId && !beforeValue)))
  ) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let access: Parameters<typeof readJiraIssueForSync>[0];
  let remote: Awaited<ReturnType<typeof readJiraIssueForSync>>;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const scope = await readJiraBoardScope(target, accessToken);
    if (target.approvedScopeHash !== scope.hash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
    access = {
      cloudId: target.cloudId,
      boardId: target.jiraBoardId,
      issueId,
      accessToken,
    };
    remote = await readJiraIssueForSync(access);
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const settled = await settleJiraJob(
        claim,
        { state: "needs_review", lastErrorCode: "push_issue_scope_unverified" },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused", visibilityGate: "quarantined" })
            .where(eq(pairing.id, target.id));
        },
      );
      if (settled)
        await publishEvent("jira.project_quarantined", { projectId });
    } else {
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(Date.now() + 30_000),
        lastErrorCode: "push_issue_unavailable",
      });
    }
    return true;
  }
  if (!remote.visible) {
    const visibility = remote.reason === "restricted" ? "hidden" : "unknown";
    const settled = await settleJiraJob(
      claim,
      { state: "needs_review", lastErrorCode: "push_issue_" + remote.reason },
      async (tx) => {
        await tx
          .update(link)
          .set({ visibility, verifiedAt: null })
          .where(eq(link.id, before.id));
      },
    );
    if (settled)
      await publishEvent("jira.visibility_expired", {
        projectId,
        hiddenTaskIds: [taskId],
      });
    return true;
  }

  if (
    field === "assignee" &&
    remote.assignee &&
    !Object.hasOwn(assignees, remote.assignee) &&
    beforeValue === null
  ) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }
  if (
    remote[field] === undefined ||
    (before.snapshot[field] === undefined && beforeValue !== remote[field])
  ) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "push_issue_field_unverified",
    });
    return true;
  }

  let wrote = false;
  if (
    remote[field] === before.snapshot[field] &&
    beforeValue !== remote[field]
  ) {
    if (field === "priority" && beforeValue) {
      let canSet: boolean;
      try {
        canSet = await jiraIssueAllowsPriority(access, beforeValue);
      } catch (error) {
        if (!(error instanceof HTTPException) || error.status !== 403) {
          await settleJiraJob(claim, {
            state: "pending",
            lastErrorCode: "push_issue_metadata_unavailable",
            runAt: new Date(Date.now() + 30_000),
          });
          return true;
        }
        canSet = false;
      }
      if (!canSet) {
        await settleJiraJob(claim, {
          state: "needs_review",
          lastErrorCode: "push_issue_priority_unavailable",
        });
        return true;
      }
    }
    const started = await beginJiraWrite(claim, undefined, async (tx) => {
      const current = await lockAndReadLocal(tx);
      if (
        field === "assignee" &&
        current?.userId &&
        !(await kaneoAssignableMembers(tx, target, [current.userId])).has(
          current.userId,
        )
      )
        return false;
      if (!current || current.fields[field] !== revision) return false;
      if (field === "labels")
        return (
          (await readKaneoJiraLabels(tx, taskId, target.workspaceId)) ===
          beforeValue
        );
      if (field === "dueDate")
        return current.dueDate?.getTime() === before.dueDate?.getTime();
      if (field === "assignee") return current.userId === before.userId;
      return current[field] === before[field];
    });
    if (!started) {
      await settleJiraJob(claim, { state: "done" });
      return true;
    }
    const write =
      field === "labels"
        ? await writeJiraIssueMutation(access, {
            method: "PUT",
            suffix: "",
            body: {
              update: { labels: jiraLabelDelta(remote[field]!, beforeValue!) },
            },
          })
        : field === "assignee"
          ? await writeJiraIssueMutation(access, {
              method: "PUT",
              suffix: "/assignee",
              body: { accountId: beforeValue },
            })
          : await writeJiraIssueFields({
              ...access,
              fields: {
                [jiraFieldKeys[field]]:
                  field === "priority"
                    ? { id: beforeValue }
                    : field === "description"
                      ? markdownToJiraAdf(before.description)
                      : beforeValue,
              },
            });
    if (write.state === "retry") {
      await settleJiraJob(claim, {
        state: "pending",
        operationState: "prepared",
        runAt: write.retryAt,
        lastErrorCode: "push_issue_rate_limited",
      });
      return true;
    }
    if (write.state === "rejected") {
      await settleJiraJob(claim, {
        state: "needs_review",
        operationState: "confirmed",
        lastErrorCode: "push_issue_rejected",
      });
      return true;
    }
    const readback = await readJiraIssueForSync(access).catch(() => undefined);
    if (
      !readback?.visible ||
      readback[field] === undefined ||
      (write.state === "unknown" && readback[field] !== beforeValue)
    ) {
      const settled = await settleJiraJob(
        claim,
        {
          state: "needs_review",
          operationState: "outcome_unknown",
          lastErrorCode: "push_issue_readback_unconfirmed",
        },
        async (tx) => {
          if (!readback?.visible)
            await tx
              .update(link)
              .set({
                visibility:
                  readback?.reason === "restricted" ? "hidden" : "unknown",
                verifiedAt: null,
              })
              .where(eq(link.id, before.id));
        },
      );
      if (settled && !readback?.visible)
        await publishEvent("jira.visibility_expired", {
          projectId,
          hiddenTaskIds: [taskId],
        });
      return true;
    }
    remote = readback;
    wrote = true;
  }

  const value = remote[field];
  if (value === undefined) return true;
  let fieldChanged = false;
  const settled = await settleJiraJob(
    claim,
    { state: "done", ...(wrote && { operationState: "confirmed" }) },
    async (tx) => {
      const current = await lockAndReadLocal(tx);
      if (!current) return;
      const sameRevision = current.fields[field] === revision;
      if (
        sameRevision &&
        beforeValue !== value &&
        value !== before.snapshot[field]
      )
        await recordAdminAction(
          {
            actorUserId: null,
            action: "jira.issue_field_conflict",
            targetType: "project",
            targetId: projectId,
            metadata: { pairingId: target.id, taskId, field },
          },
          tx,
        );
      const assignee =
        field === "assignee"
          ? await mappedKaneoAssignee(tx, target, value)
          : undefined;
      if (field === "labels" && sameRevision && typeof value === "string") {
        fieldChanged = await applyJiraTaskLabels(
          tx,
          { taskId, workspaceId: target.workspaceId },
          await readKaneoJiraLabels(tx, taskId, target.workspaceId),
          value,
        );
      }
      const change =
        field === "labels"
          ? {}
          : field === "assignee"
            ? assignee !== undefined && current.userId !== assignee
              ? { userId: assignee }
              : {}
            : jiraValueToTaskChange(field, value, target.fieldMapping);
      if (sameRevision && beforeValue !== value && Object.keys(change).length) {
        await tx.update(task).set(change).where(eq(task.id, taskId));
        await recordTaskMutation(
          tx,
          {
            id: taskId,
            projectId,
            title: current.title,
            dueDate: current.dueDate,
          },
          change,
          undefined,
          "jira",
        );
        fieldChanged = true;
      }
      await tx
        .update(link)
        .set({
          snapshot:
            sameRevision || wrote
              ? { ...current.snapshot, [field]: value }
              : current.snapshot,
          visibility: "ok",
          verifiedAt: new Date(),
        })
        .where(eq(link.id, current.id));
    },
  );
  if (settled && fieldChanged)
    await publishEvent(
      field === "labels" ? "task.labels_updated" : "task.updated",
      {
        projectId,
        taskId,
        origin: "jira",
        ...(field === "labels" && { workspaceId: target.workspaceId }),
      },
    );
  return true;
}
