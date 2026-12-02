import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { getJiraAccessToken } from "./access-token";
import { checkJiraIssueVisibility } from "./check-issue-visibility";
import { claimJiraJob } from "./claim-job";
import { jiraEntityId, readJiraCommentPage } from "./read-jira-comment";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";

const PAGE_CEILING = 10_000;
const payload = z.object({
  issueId: jiraEntityId,
  startAt: z.number().int().nonnegative().max(PAGE_CEILING).default(0),
  bootstrapDrain: z.boolean().optional(),
  repairId: z.string().min(1).max(64).optional(),
  knownAfterId: z.string().max(64).nullable().optional(),
  knownPages: z.number().int().min(0).max(500).default(0),
});
const job = schema.jiraJobTable;
const link = schema.jiraIssueLinkTable;
const task = schema.taskTable;
const commentLink = schema.jiraCommentLinkTable;

export async function runJiraCommentScan(workerId: string) {
  const claim = await claimJiraJob(workerId, ["scan_comments"]);
  if (!claim) return false;
  const parsed = payload.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!parsed.success || !target) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "scan_comments_invalid_scope",
    });
    return true;
  }
  const {
    issueId,
    startAt,
    bootstrapDrain,
    repairId,
    knownAfterId,
    knownPages,
  } = parsed.data;
  const { id, cloudId, projectId, generation } = target;
  const scope = and(
    eq(link.projectSyncId, id),
    eq(link.jiraIssueId, issueId),
    eq(task.projectId, projectId),
    isNull(link.tombstonedAt),
  );
  const [issue] = await db
    .select({ id: link.id })
    .from(link)
    .innerJoin(task, eq(task.id, link.taskId))
    .where(scope);
  if (!issue) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }

  type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
  const enqueueChecks = async (tx: Transaction, commentIds: string[]) => {
    if (!commentIds.length) return;
    await tx
      .insert(job)
      .values(
        commentIds.map((commentId) => ({
          type: "refresh_comment",
          projectSyncId: id,
          generation,
          aggregateKey: claim.aggregateKey,
          payload: { issueId, commentId, bootstrapDrain, repairId },
          dedupeKey: JSON.stringify(["scan_comment", claim.id, commentId]),
        })),
      )
      .onConflictDoNothing({ target: job.dedupeKey });
  };
  if (knownAfterId !== undefined) {
    const linked = await db
      .select({ id: commentLink.id, commentId: commentLink.jiraCommentId })
      .from(commentLink)
      .where(
        and(
          eq(commentLink.issueLinkId, issue.id),
          eq(commentLink.origin, "jira"),
          isNull(commentLink.tombstonedAt),
          isNotNull(commentLink.jiraCommentId),
          knownAfterId ? gt(commentLink.id, knownAfterId) : undefined,
        ),
      )
      .orderBy(asc(commentLink.id))
      .limit(21);
    await settleJiraJob(
      claim,
      linked.length <= 20
        ? { state: "done" }
        : knownPages + 1 >= 500
          ? { state: "needs_review", lastErrorCode: "scan_comments_limit" }
          : {
              state: "pending",
              lastErrorCode: null,
              runAt: new Date(),
              payload: {
                ...parsed.data,
                knownAfterId: linked[19]!.id,
                knownPages: knownPages + 1,
              },
            },
      (tx) =>
        enqueueChecks(
          tx,
          linked
            .slice(0, 20)
            .flatMap(({ commentId }) => (commentId ? [commentId] : [])),
        ),
    );
    return true;
  }

  let parent: Awaited<ReturnType<typeof checkJiraIssueVisibility>> | undefined;
  let page: Awaited<ReturnType<typeof readJiraCommentPage>> | undefined;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const access = { cloudId, issueId, accessToken };
    parent = await checkJiraIssueVisibility({
      ...access,
      boardId: target.jiraBoardId,
    });
    page = parent.visible ? await readJiraCommentPage(access, startAt) : null;
  } catch {
    // Settlement revokes existing visibility when access cannot be verified.
  }
  if (!page) {
    let invalidated: string | undefined;
    const settled = await settleJiraJob(
      claim,
      page === null
        ? {
            state: "needs_review",
            lastErrorCode: "scan_comments_access_unverified",
          }
        : repairId && claim.attempts >= 5
          ? {
              state: "needs_review",
              lastErrorCode: "scan_comments_unavailable",
            }
          : {
              state: "pending",
              lastErrorCode: "scan_comments_unavailable",
              runAt: new Date(Date.now() + 30_000),
            },
      async (tx) => {
        const [current] = await tx
          .select({ id: link.id, taskId: link.taskId })
          .from(link)
          .innerJoin(task, eq(task.id, link.taskId))
          .where(scope)
          .for("update", { of: task });
        if (!current) return;
        if (parent?.visible) {
          await tx
            .update(commentLink)
            .set({ visibility: "unknown", verifiedAt: null })
            .where(
              and(
                eq(commentLink.issueLinkId, current.id),
                eq(commentLink.origin, "jira"),
                eq(commentLink.visibility, "ok"),
              ),
            );
        } else {
          await tx
            .update(link)
            .set({ visibility: "unknown", verifiedAt: null })
            .where(eq(link.id, current.id));
        }
        invalidated = current.taskId;
      },
    );
    if (settled && invalidated && target.state === "active") {
      if (parent?.visible)
        await publishEvent("comment.updated", {
          projectId,
          taskId: invalidated,
          origin: "jira",
        });
      else
        await publishEvent("jira.visibility_expired", {
          projectId,
          hiddenTaskIds: [invalidated],
        });
    }
    return true;
  }

  await settleJiraJob(
    claim,
    page.next === null
      ? repairId
        ? {
            state: "pending",
            lastErrorCode: null,
            runAt: new Date(),
            payload: { ...parsed.data, knownAfterId: null },
          }
        : { state: "done" }
      : page.next >= PAGE_CEILING
        ? { state: "needs_review", lastErrorCode: "scan_comments_limit" }
        : {
            state: "pending",
            lastErrorCode: null,
            runAt: new Date(),
            payload: { ...parsed.data, startAt: page.next },
          },
    (tx) =>
      enqueueChecks(
        tx,
        page.comments.map(({ id }) => id),
      ),
  );
  return true;
}
