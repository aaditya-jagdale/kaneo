import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { readJiraBoardIssuePage } from "./read-board-issue-page";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";

const job = schema.jiraJobTable;
const link = schema.jiraIssueLinkTable;
const pairing = schema.jiraProjectSyncTable;
const LIMIT = 500;
const PAGE_SIZE = 20;
const repair = z.object({
  phase: z.enum(["board", "links", "finish"]),
  pages: z.number().int().nonnegative().max(LIMIT).default(0),
  nextPageToken: z.string().max(4096).optional(),
  afterLinkId: z.string().max(64).optional(),
  failures: z.number().int().min(0).max(5).default(0),
  truncated: z.boolean().optional(),
});

export async function runJiraBoardRepair(workerId: string) {
  const claim = await claimJiraJob(workerId, ["repair_board"]);
  if (!claim) return false;
  const state = repair.safeParse(claim.payload);
  const target = await readJiraRefreshTarget(claim);
  if (!state.success || target?.state !== "active") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "repair_invalid_scope",
    });
    return true;
  }
  const progress = state.data;
  const { id, projectId, cloudId, generation } = target;
  if (progress.phase === "finish") {
    const descendants = and(
      eq(job.projectSyncId, id),
      eq(job.generation, generation),
      sql`${job.payload}->>'repairId' = ${claim.id}`,
    );
    const [pending] = await db
      .select({ id: job.id })
      .from(job)
      .where(and(descendants, inArray(job.state, ["pending", "running"])))
      .limit(1);
    if (pending) {
      await settleJiraJob(claim, {
        state: "pending",
        lastErrorCode: null,
        runAt: new Date(Date.now() + 5_000),
      });
      return true;
    }
    const [unresolved] = await db
      .select({ id: job.id })
      .from(job)
      .where(and(descendants, inArray(job.state, ["failed", "needs_review"])))
      .limit(1);
    const settled = await settleJiraJob(
      claim,
      progress.truncated || unresolved
        ? {
            state: "needs_review",
            lastErrorCode: progress.truncated
              ? "repair_page_limit"
              : "repair_revalidation_incomplete",
          }
        : { state: "done" },
      async (tx) => {
        await tx
          .update(pairing)
          .set({ lastRepairAt: new Date() })
          .where(eq(pairing.id, id));
      },
    );
    if (settled) await publishEvent("project.updated", { projectId });
    return true;
  }

  let issueIds: string[];
  let next: z.infer<typeof repair>;
  if (progress.phase === "board") {
    try {
      const accessToken = await getJiraAccessToken(
        target.connectionId,
        target.workspaceId,
      );
      if (progress.pages === 0) {
        const scope = await readJiraBoardScope(target, accessToken);
        if (scope.hash !== target.approvedScopeHash)
          throw new HTTPException(409, { message: "Jira board scope changed" });
      }
      const page = await readJiraBoardIssuePage({
        cloudId,
        boardId: target.jiraBoardId,
        accessToken,
        nextPageToken: progress.nextPageToken,
      });
      issueIds = page.issues.map(({ id }) => id);
      const limited =
        Boolean(page.nextPageToken) && progress.pages + 1 >= LIMIT;
      next =
        page.nextPageToken && !limited
          ? {
              phase: "board",
              pages: progress.pages + 1,
              failures: 0,
              nextPageToken: page.nextPageToken,
            }
          : { phase: "links", pages: 0, failures: 0, truncated: limited };
    } catch (error) {
      if (error instanceof HTTPException && [403, 409].includes(error.status)) {
        const settled = await settleJiraJob(
          claim,
          { state: "needs_review", lastErrorCode: "repair_scope_unverified" },
          async (tx) => {
            await tx
              .update(pairing)
              .set({ state: "paused", visibilityGate: "quarantined" })
              .where(eq(pairing.id, id));
          },
        );
        if (settled)
          await publishEvent("jira.project_quarantined", { projectId });
      } else {
        await settleJiraJob(
          claim,
          progress.failures >= 4
            ? {
                state: "needs_review",
                lastErrorCode: "repair_board_unavailable",
              }
            : {
                state: "pending",
                lastErrorCode: "repair_board_unavailable",
                runAt: new Date(Date.now() + 30_000),
                payload: { ...progress, failures: progress.failures + 1 },
              },
        );
      }
      return true;
    }
  } else {
    const linked = await db
      .select({ id: link.id, jiraIssueId: link.jiraIssueId })
      .from(link)
      .where(
        and(
          eq(link.projectSyncId, id),
          isNull(link.tombstonedAt),
          progress.afterLinkId ? gt(link.id, progress.afterLinkId) : undefined,
        ),
      )
      .orderBy(asc(link.id))
      .limit(PAGE_SIZE + 1);
    issueIds = linked.slice(0, PAGE_SIZE).map(({ jiraIssueId }) => jiraIssueId);
    const hasMore = linked.length > PAGE_SIZE;
    const limited = hasMore && progress.pages + 1 >= LIMIT;
    next =
      hasMore && !limited
        ? {
            ...progress,
            pages: progress.pages + 1,
            afterLinkId: linked[PAGE_SIZE - 1]!.id,
          }
        : {
            phase: "finish",
            failures: 0,
            pages: 0,
            truncated: progress.truncated || limited,
          };
  }

  await settleJiraJob(
    claim,
    { state: "pending", lastErrorCode: null, runAt: new Date(), payload: next },
    async (tx) => {
      if (!issueIds.length) return;
      const [unresolved] =
        progress.phase === "board"
          ? await tx
              .select({ id: job.id })
              .from(job)
              .where(
                and(
                  eq(job.projectSyncId, id),
                  eq(job.generation, generation),
                  inArray(job.type, ["create_issue", "bootstrap_export"]),
                  inArray(job.operationState, ["in_flight", "outcome_unknown"]),
                ),
              )
              .limit(1)
          : [];
      await tx
        .insert(job)
        .values(
          issueIds.flatMap((issueId) => {
            const values = {
              projectSyncId: id,
              generation,
              aggregateKey: JSON.stringify([cloudId, issueId]),
              payload: { issueId, repairId: claim.id },
            };
            const refresh = {
              ...values,
              type: "refresh_issue",
              dedupeKey: JSON.stringify(["repair_issue", claim.id, issueId]),
            };
            return unresolved
              ? [
                  {
                    ...values,
                    type: "recover_issue_create",
                    dedupeKey: JSON.stringify([
                      "repair_issue_create",
                      claim.id,
                      issueId,
                    ]),
                  },
                  refresh,
                ]
              : [refresh];
          }),
        )
        .onConflictDoNothing({ target: job.dedupeKey });
    },
  );
  return true;
}
