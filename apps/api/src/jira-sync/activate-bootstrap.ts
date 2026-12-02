import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { schema } from "../database";
import { publishEvent } from "../events";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { readJiraBoardScope } from "./read-board-scope";
import { readJiraRefreshTarget } from "./refresh-target";
import { settleJiraJob } from "./settle-job";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;

export async function runJiraBootstrapActivation(workerId: string) {
  const claim = await claimJiraJob(workerId, ["activate_bootstrap"]);
  if (!claim) return false;
  const target = await readJiraRefreshTarget(claim);
  if (!target || target.state !== "bootstrapping") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "bootstrap_activation_invalid_scope",
    });
    return true;
  }

  let scopeChanged: boolean;
  try {
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const scope = await readJiraBoardScope(target, accessToken);
    scopeChanged = target.approvedScopeHash !== scope.hash;
  } catch (error) {
    if (
      !(error instanceof HTTPException) ||
      ![403, 409].includes(error.status)
    ) {
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(Date.now() + 30_000),
        lastErrorCode: "bootstrap_scope_unavailable",
      });
      return true;
    }
    scopeChanged = true;
  }
  if (scopeChanged) {
    const paused = await settleJiraJob(
      claim,
      { state: "needs_review", lastErrorCode: "bootstrap_scope_changed" },
      async (tx) => {
        await tx
          .update(pairing)
          .set({ state: "paused" })
          .where(eq(pairing.id, target.id));
      },
    );
    if (paused)
      await publishEvent("jira.project_quarantined", {
        projectId: target.projectId,
      });
    return true;
  }

  const resuming =
    (target.bootstrapCheckpoint as { resume?: boolean } | null)?.resume ===
    true;
  const activated = await settleJiraJob(
    claim,
    { state: "done" },
    async (tx) => {
      await tx
        .update(pairing)
        .set({
          state: "active",
          visibilityGate: "open",
          bootstrapCheckpoint: sql`(${pairing.bootstrapCheckpoint} - 'resume') || jsonb_build_object('activatedAt', clock_timestamp())`,
        })
        .where(eq(pairing.id, target.id));
      if (resuming)
        await tx
          .insert(job)
          .values({
            projectSyncId: target.id,
            generation: target.generation,
            type: "repair_board",
            aggregateKey: JSON.stringify(["repair", target.id]),
            dedupeKey: JSON.stringify([
              "resume_repair",
              target.id,
              target.generation,
            ]),
            payload: { phase: "board" },
          })
          .onConflictDoNothing({ target: job.dedupeKey });
    },
  );
  if (activated)
    await publishEvent("project.updated", { projectId: target.projectId });
  return true;
}
