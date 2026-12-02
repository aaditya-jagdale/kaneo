import { and, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { enqueueJiraCommentScan } from "./enqueue-comment-scan";
import { getJiraAccessToken } from "./access-token";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";

const {
  jiraProjectSyncTable: pairing,
  taskTable: task,
  jiraIssueLinkTable: link,
  jiraCommentLinkTable: comment,
} = schema;
const request = z.object({
  taskId: z.string().min(1).max(64),
  issueId: z.string().regex(/^[1-9]\d{0,19}$/),
  actorId: z.string().min(1).max(64),
});

export async function runJiraTaskAccessVerification(
  workerId: string,
  jobId?: string,
) {
  const claim = await claimJiraJob(workerId, ["verify_task_access"], jobId);
  if (!claim) return false;
  const parsed = request.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!parsed.success || target?.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "task_access_invalid_scope",
    });
    return true;
  }
  const { id, workspaceId, projectId, connectionId, jiraBoardId, cloudId } =
    target;
  const { issueId, taskId, actorId } = parsed.data;
  const scope = and(
    eq(link.projectSyncId, id),
    eq(link.taskId, taskId),
    eq(link.jiraIssueId, issueId),
    isNull(link.tombstonedAt),
    inArray(
      link.taskId,
      db
        .select({ id: task.id })
        .from(task)
        .where(eq(task.projectId, projectId)),
    ),
  );
  const [linked] = await db
    .select({ id: link.id, visibility: link.visibility })
    .from(link)
    .where(scope);
  if (!linked) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "task_access_missing_link",
    });
    return true;
  }
  let quarantine = false;
  let checked: Awaited<ReturnType<typeof checkJiraIssueVisibility>> | undefined;
  try {
    const accessToken = await getJiraAccessToken(connectionId, workspaceId);
    const board = await readJiraBoardScope(target, accessToken);
    quarantine = target.approvedScopeHash !== board.hash;
    if (!quarantine)
      checked = await checkJiraIssueVisibility({
        cloudId,
        boardId: jiraBoardId,
        issueId,
        accessToken,
      });
  } catch (error) {
    quarantine =
      error instanceof HTTPException && [403, 409].includes(error.status);
  }
  const visible = checked?.visible === true;
  const visibility = visible
    ? "ok"
    : checked?.visible === false && checked.reason === "restricted"
      ? "hidden"
      : "unknown";
  let applied = false;
  const settled = await settleJiraJob(claim, { state: "done" }, async (tx) => {
    if (quarantine) {
      await tx
        .update(pairing)
        .set({ state: "paused", visibilityGate: "quarantined" })
        .where(eq(pairing.id, id));
    }
    const [changed] = await tx
      .update(link)
      .set({ visibility, verifiedAt: visible ? new Date() : null })
      .where(scope)
      .returning({ id: link.id });
    if (!changed) return;
    applied = true;
    if (!visible || linked.visibility !== "ok")
      await tx
        .update(comment)
        .set({ visibility: "unknown", verifiedAt: null })
        .where(
          and(
            eq(comment.issueLinkId, changed.id),
            eq(comment.origin, "jira"),
            isNull(comment.tombstonedAt),
          ),
        );
    if (visible)
      await enqueueJiraCommentScan(tx, {
        pairingId: id,
        generation: claim.generation,
        cloudId,
        issueId,
        bootstrap: false,
        knownOnly: true,
        sourceJobId: claim.id + ":" + claim.fence.toString(),
      });
    if (quarantine || (!visible && linked.visibility === "ok"))
      await recordAdminAction(
        {
          actorUserId: actorId,
          action: "jira.task_access_unverified",
          targetType: "project",
          targetId: projectId,
          metadata: { workspaceId, pairingId: id, taskId },
        },
        tx,
      );
  });
  if (settled && quarantine)
    await publishEvent("jira.project_quarantined", { projectId });
  else if (settled && applied && visible)
    await publishEvent("task.updated", { projectId, taskId, origin: "jira" });
  else if (settled && applied)
    await publishEvent("jira.visibility_expired", {
      projectId,
      hiddenTaskIds: [taskId],
    });
  return true;
}
