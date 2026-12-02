import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { publishTaskMutation } from "../task/controllers/task-mutation-effects";
import { getJiraAccessToken } from "./access-token";
import { readJiraIssueForSync } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { mappedJiraStatusChange } from "./mapped-status-change";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { readJiraTransitions } from "./read-jira-transitions";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import { jiraMappedColumn, jiraMappedStatus } from "./status-mapping";
import { writeJiraIssueMutation } from "./write-jira-issue-fields";

const payload = z.object({
  taskId: z.string().min(1).max(64),
  issueId: z.string().regex(/^[1-9]\d{0,19}$/),
  revision: z.string().regex(/^[1-9]\d{0,19}$/),
  field: z.literal("status"),
});
const pairing = schema.jiraProjectSyncTable;
const project = schema.projectTable;
const link = schema.jiraIssueLinkTable;
const task = schema.taskTable;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function runJiraIssueTransition(workerId: string) {
  const claim = await claimJiraJob(workerId, ["transition_issue"]);
  if (!claim) return false;
  const intent = payload.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!intent.success || target?.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "transition_issue_invalid_scope",
    });
    return true;
  }
  const { taskId, issueId, revision } = intent.data;
  const { projectId, cloudId, statusMapping } = target;
  const local = (source: typeof db | Transaction) =>
    source
      .select({
        linkId: link.id,
        fields: link.fieldRevisions,
        snapshot: link.snapshot,
        title: task.title,
        status: task.status,
        columnId: task.columnId,
        userId: task.userId,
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
  const [before] = await local(db);
  const desired = before && jiraMappedStatus(statusMapping, before.columnId);
  if (before?.fields.status !== revision || !desired) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  let access: Parameters<typeof readJiraIssueForSync>[0];
  let jira: Awaited<ReturnType<typeof readJiraIssueForSync>> | undefined;
  let options: Awaited<ReturnType<typeof readJiraTransitions>> = [];
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const scope = await readJiraBoardScope(target, accessToken);
    if (target.approvedScopeHash !== scope.hash)
      throw new HTTPException(409, { message: "Jira board scope changed" });
    access = { cloudId, boardId: target.jiraBoardId, issueId, accessToken };
    jira = await readJiraIssueForSync(access);
    if (
      jira.visible &&
      jira.statusId === before.snapshot.statusId &&
      jira.statusId !== desired
    )
      options = await readJiraTransitions(access);
  } catch (error) {
    if (error instanceof HTTPException && [403, 409].includes(error.status)) {
      const paused = await settleJiraJob(
        claim,
        {
          state: "needs_review",
          lastErrorCode: "transition_issue_scope_changed",
        },
        async (tx) => {
          await tx
            .update(pairing)
            .set({ state: "paused", visibilityGate: "quarantined" })
            .where(eq(pairing.id, target.id));
        },
      );
      if (paused) await publishEvent("jira.project_quarantined", { projectId });
    } else {
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(Date.now() + 30_000),
        lastErrorCode: "transition_issue_unavailable",
      });
    }
    return true;
  }

  let review: string | undefined;
  let operationState: "confirmed" | "failed" | "outcome_unknown" | undefined;
  if (
    jira.visible &&
    jira.statusId !== desired &&
    jira.statusId === before.snapshot.statusId
  ) {
    const candidates = options.filter(
      ({ to, isAvailable }) => to.id === desired && isAvailable !== false,
    );
    const [selected] = candidates;
    if (
      candidates.length !== 1 ||
      !selected ||
      (selected.hasScreen && !selected.fields) ||
      Object.values(selected.fields ?? {}).some(
        ({ required, hasDefaultValue }) => required && !hasDefaultValue,
      )
    ) {
      review =
        candidates.length > 1
          ? "transition_issue_ambiguous"
          : "transition_issue_unavailable";
    } else {
      const allowed = await beginJiraWrite(
        claim,
        { ...claim.payload, desired },
        async (tx) => {
          const [current] = await local(tx).for("update", { of: task });
          return (
            current?.fields.status === revision &&
            current.columnId === before.columnId
          );
        },
      );
      if (!allowed) {
        await settleJiraJob(claim, { state: "done" });
        return true;
      }
      const outcome = await writeJiraIssueMutation(access, {
        method: "POST",
        suffix: "/transitions",
        body: { transition: { id: selected.id } },
      });
      if (outcome.state === "retry") {
        await settleJiraJob(claim, {
          state: "pending",
          operationState: "prepared",
          runAt: outcome.retryAt,
          lastErrorCode: "transition_issue_rate_limited",
        });
        return true;
      }
      jira = await readJiraIssueForSync(access).catch(() => undefined);
      if (jira?.visible && jira.statusId === desired) {
        operationState = "confirmed";
      } else {
        operationState =
          outcome.state === "rejected"
            ? "failed"
            : outcome.state === "accepted" && jira?.visible
              ? "confirmed"
              : "outcome_unknown";
        review = "transition_issue_readback_unconfirmed";
      }
    }
  }

  if (!jira?.visible) {
    const visibility = jira?.reason === "restricted" ? "hidden" : "unknown";
    const hidden = await settleJiraJob(
      claim,
      {
        state: "needs_review",
        operationState,
        lastErrorCode: review ?? "transition_issue_access_unverified",
      },
      async (tx) => {
        await tx
          .update(link)
          .set({ visibility, verifiedAt: null })
          .where(eq(link.id, before.linkId));
      },
    );
    if (hidden)
      await publishEvent("jira.visibility_expired", {
        projectId,
        hiddenTaskIds: [taskId],
      });
    return true;
  }

  const statusId = jira.statusId;
  const columnId = jiraMappedColumn(statusMapping, statusId);
  let move:
    | { before: typeof before; after: { status: string; columnId: string } }
    | undefined;
  const settled = await settleJiraJob(
    claim,
    review
      ? { state: "needs_review", operationState, lastErrorCode: review }
      : {
          state: "done",
          operationState:
            operationState === "confirmed" ? operationState : undefined,
        },
    async (tx) => {
      if (columnId)
        await tx
          .select({ id: project.id })
          .from(project)
          .where(eq(project.id, projectId))
          .for("update", { of: project });
      const [current] = await local(tx).for("update", { of: task });
      if (!current) return;
      const sameRevision = current.fields.status === revision;
      if (sameRevision) {
        const after = await mappedJiraStatusChange(
          tx,
          projectId,
          columnId,
          current,
        );
        if (after) {
          await tx.update(task).set(after).where(eq(task.id, taskId));
          move = { before: current, after };
        }
      }
      await tx
        .update(link)
        .set({
          snapshot:
            sameRevision || operationState === "confirmed"
              ? { ...current.snapshot, statusId }
              : current.snapshot,
          visibility: "ok",
          verifiedAt: new Date(),
        })
        .where(eq(link.id, current.linkId));
    },
  );
  if (settled && move)
    await publishTaskMutation(
      move.before,
      {
        ...move.after,
        id: taskId,
        projectId,
        title: move.before.title,
        userId: move.before.userId,
      },
      undefined,
      { fields: ["status"], origin: "jira" },
    );
  return true;
}
