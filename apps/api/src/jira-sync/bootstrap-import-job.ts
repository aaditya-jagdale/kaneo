import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { readJiraBoardIssuePage } from "./read-board-issue-page";
import { settleJiraJob } from "./settle-job";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;
const CATCHUP_PAGE_LIMIT = 500;

export async function runJiraBootstrapImport(workerId: string) {
  const claim = await claimJiraJob(workerId, [
    "bootstrap_import",
    "bootstrap_catchup",
  ]);
  if (!claim) return false;

  const [target] = await db
    .select()
    .from(pairing)
    .where(
      and(
        eq(pairing.id, claim.projectSyncId),
        eq(pairing.generation, claim.generation),
        eq(pairing.state, "bootstrapping"),
      ),
    );
  if (!target) return true;

  const catchingUp = claim.type === "bootstrap_catchup";
  const checkpoint = target.bootstrapCheckpoint as {
    verifiedAt?: string;
  } | null;
  const since = Date.parse(checkpoint?.verifiedAt ?? "");
  if (catchingUp && !Number.isFinite(since)) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "bootstrap_checkpoint_invalid",
    });
    return true;
  }
  const pages =
    typeof claim.payload.pages === "number" ? claim.payload.pages : 0;
  let page: Awaited<ReturnType<typeof readJiraBoardIssuePage>>;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    page = await readJiraBoardIssuePage({
      cloudId: target.cloudId,
      boardId: target.jiraBoardId,
      accessToken,
      jql: catchingUp ? "updated >= " + since : undefined,
      nextPageToken:
        typeof claim.payload.nextPageToken === "string"
          ? claim.payload.nextPageToken
          : undefined,
    });
  } catch (error) {
    await settleJiraJob(
      claim,
      error instanceof HTTPException && error.status === 403
        ? { state: "failed", lastErrorCode: "bootstrap_board_access_denied" }
        : {
            state: "pending",
            lastErrorCode: "bootstrap_board_unavailable",
            runAt: new Date(Date.now() + 30_000),
          },
    );
    return true;
  }

  const limitReached = catchingUp && pages + 1 >= CATCHUP_PAGE_LIMIT;
  await settleJiraJob(
    claim,
    page.nextPageToken
      ? limitReached
        ? {
            state: "needs_review",
            lastErrorCode: "bootstrap_catchup_page_limit",
          }
        : {
            state: "pending",
            lastErrorCode: null,
            runAt: new Date(),
            payload: { nextPageToken: page.nextPageToken, pages: pages + 1 },
          }
      : { state: "done" },
    async (tx) => {
      if (page.issues.length > 0) {
        await tx
          .insert(job)
          .values(
            page.issues.map(({ id }) => ({
              type: catchingUp ? "refresh_issue" : "bootstrap_issue",
              projectSyncId: target.id,
              generation: target.generation,
              payload: { issueId: id },
              aggregateKey: JSON.stringify([target.cloudId, id]),
              dedupeKey: JSON.stringify([
                claim.type,
                target.id,
                target.generation,
                id,
              ]),
            })),
          )
          .onConflictDoNothing({ target: job.dedupeKey });
      }
      if (page.nextPageToken) return;
      if (catchingUp) {
        // Both this settlement and webhook receipt insertion lock the pairing.
        await tx
          .update(job)
          .set({
            payload: sql`${job.payload} || '{"bootstrapDrain":true}'::jsonb`,
          })
          .where(
            and(
              eq(job.projectSyncId, target.id),
              eq(job.generation, target.generation),
              eq(job.state, "pending"),
              inArray(job.type, ["refresh_issue", "refresh_comment"]),
            ),
          );
      }
      const nextType = catchingUp ? "activate_bootstrap" : "bootstrap_catchup";
      await tx
        .insert(job)
        .values({
          type: nextType,
          projectSyncId: target.id,
          generation: target.generation,
          aggregateKey: claim.aggregateKey,
          dedupeKey: JSON.stringify([nextType, target.id, target.generation]),
        })
        .onConflictDoNothing({ target: job.dedupeKey });
      await tx
        .update(pairing)
        .set({
          bootstrapCheckpoint: sql`${pairing.bootstrapCheckpoint} || jsonb_build_object(${catchingUp ? "caughtUpAt" : "enumeratedAt"}::text, clock_timestamp())`,
        })
        .where(eq(pairing.id, target.id));
    },
  );
  return true;
}
