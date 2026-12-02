import { and, eq, isNull } from "drizzle-orm";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { deleteJiraWebhooks } from "./cleanup-pairing-webhook";
import { readJiraBoardScope } from "./read-board-scope";
import { commentWebhookEvents, issueWebhookEvents } from "./receive-webhook";
import { settleJiraJob } from "./settle-job";
import {
  JiraWebhookMaintenanceError,
  readJiraMatchingWebhooks,
} from "./webhook-renewal-api";
import {
  jiraWebhookCallbackHash,
  jiraWebhookRegistrationUrl,
  readJiraWebhookCallbackConfig,
  webhookRegistrationEvidence,
} from "./webhook-registration-evidence";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const required = [...issueWebhookEvents, ...commentWebhookEvents];
class RegistrationChanged extends Error {}

export async function runJiraWebhookRegistrationRecovery(workerId: string) {
  const claim = await claimJiraJob(workerId, ["recover_webhook_registration"]);
  if (!claim) return false;
  const [target] = await db
    .select()
    .from(pairing)
    .where(eq(pairing.id, claim.projectSyncId));
  const originalId = claim.payload.registrationJobId;
  if (!target || typeof originalId !== "string") {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "webhook_recovery_missing_attempt",
    });
    return true;
  }
  const originalScope = and(
    eq(job.id, originalId),
    eq(job.projectSyncId, target.id),
    eq(job.generation, claim.generation),
    eq(job.type, "register_webhook"),
  );
  const [original] = await db.select().from(job).where(originalScope);
  if (
    original?.state === "running" ||
    (original?.state === "pending" &&
      target.generation === claim.generation &&
      target.state === "bootstrapping")
  ) {
    await settleJiraJob(claim, {
      state: "pending",
      runAt: new Date(Date.now() + 15_000),
      lastErrorCode: null,
    });
    return true;
  }
  if (
    !original ||
    !["outcome_unknown", "retired"].includes(original.operationState ?? "")
  ) {
    await settleJiraJob(claim, { state: "done" });
    return true;
  }
  const evidence = webhookRegistrationEvidence.safeParse(original.payload);
  if (!evidence.success) {
    await settleJiraJob(claim, {
      state: "needs_review",
      lastErrorCode: "webhook_recovery_missing_evidence",
    });
    return true;
  }

  const { callbackHash, webhookGeneration, jqlFilter } = evidence.data;
  const callback = readJiraWebhookCallbackConfig();
  const currentUrl = callback && jiraWebhookRegistrationUrl(target, callback);
  const currentAttempt =
    original.operationState === "outcome_unknown" &&
    target.state === "bootstrapping" &&
    target.generation === claim.generation &&
    target.webhookGeneration === webhookGeneration &&
    !target.webhookId;
  const mayAdopt =
    currentAttempt &&
    currentUrl &&
    jiraWebhookCallbackHash(currentUrl) === callbackHash;
  let failure: string | undefined;
  let retryAfter = 0;
  let matched: Awaited<ReturnType<typeof readJiraMatchingWebhooks>> | undefined;
  try {
    if (currentAttempt && !callback)
      throw new Error("Jira webhook callback configuration is unavailable");
    const accessToken = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    matched = await readJiraMatchingWebhooks(
      target.cloudId,
      accessToken,
      callbackHash,
    );
    if (!matched.length) {
      failure = "webhook_recovery_unconfirmed";
    } else if (!mayAdopt) {
      const current = ["active", "bootstrapping"].includes(target.state)
        ? target.webhookId
        : null;
      const obsolete = matched
        .map(({ id }) => id)
        .filter((id) => String(id) !== current);
      if (obsolete.length) await deleteJiraWebhooks(target, obsolete);
    } else {
      const scope = await readJiraBoardScope(target, accessToken);
      if (scope.hash !== target.approvedScopeHash)
        failure = "webhook_recovery_scope_changed";
    }
  } catch (error) {
    failure = "webhook_recovery_unavailable";
    if (error instanceof JiraWebhookMaintenanceError && error.retryAfter) {
      const retry = error.retryAfter;
      const parsed = /^\d+$/.test(retry)
        ? Date.now() + Number(retry) * 1000
        : Date.parse(retry);
      if (Number.isFinite(parsed)) retryAfter = parsed;
    }
  }
  if (failure) {
    const count =
      (typeof claim.payload.checks === "number" ? claim.payload.checks : 0) + 1;
    const settled = await settleJiraJob(
      claim,
      count < 5
        ? {
            state: "pending",
            runAt: new Date(Math.max(Date.now() + 30_000 * count, retryAfter)),
            lastErrorCode: failure,
            payload: { registrationJobId: originalId, checks: count },
          }
        : { state: "needs_review", lastErrorCode: failure },
    );
    if (settled && count >= 5)
      await publishEvent("project.updated", { projectId: target.projectId });
    return true;
  }
  if (mayAdopt) {
    const match = matched?.[0];
    const expiry = new Date(match?.expirationDate ?? "");
    if (
      !match ||
      matched?.length !== 1 ||
      !(expiry.getTime() > Date.now()) ||
      match.jqlFilter?.toLowerCase().replace(/\s+/g, "") !==
        jqlFilter.toLowerCase().replace(/\s+/g, "") ||
      match.fieldIdsFilter?.length ||
      match.issuePropertyKeysFilter?.length ||
      match.events?.length !== required.length ||
      !required.every((event) => match.events?.includes(event))
    ) {
      const settled = await settleJiraJob(claim, {
        state: "needs_review",
        lastErrorCode: "webhook_recovery_mismatch",
      });
      if (settled)
        await publishEvent("project.updated", { projectId: target.projectId });
      return true;
    }
    try {
      const settled = await settleJiraJob(
        claim,
        { state: "done" },
        async (tx) => {
          const [adopted] = await tx
            .update(pairing)
            .set({ webhookId: String(match.id), webhookExpiresAt: expiry })
            .where(
              and(
                eq(pairing.id, target.id),
                eq(pairing.state, "bootstrapping"),
                eq(pairing.generation, claim.generation),
                eq(pairing.webhookGeneration, webhookGeneration),
                isNull(pairing.webhookId),
              ),
            )
            .returning({ id: pairing.id });
          const [confirmed] = await tx
            .update(job)
            .set({
              state: "done",
              operationState: "confirmed",
              lastErrorCode: null,
            })
            .where(
              and(originalScope, eq(job.operationState, "outcome_unknown")),
            )
            .returning({ id: job.id });
          if (!adopted || !confirmed) throw new RegistrationChanged();
        },
      );
      if (settled)
        await publishEvent("project.updated", { projectId: target.projectId });
    } catch (error) {
      if (!(error instanceof RegistrationChanged)) throw error;
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(),
        lastErrorCode: null,
      });
    }
  } else {
    const settled = await settleJiraJob(
      claim,
      { state: "done" },
      async (tx) => {
        await tx
          .update(pairing)
          .set({ state: "paused" })
          .where(
            and(
              eq(pairing.id, target.id),
              eq(pairing.generation, claim.generation),
              eq(pairing.state, "bootstrapping"),
              isNull(pairing.webhookId),
            ),
          );
        await tx
          .update(job)
          .set({
            state: "done",
            operationState: "retired",
            lastErrorCode: "webhook_registration_cleaned_up",
          })
          .where(and(originalScope, eq(job.operationState, "outcome_unknown")));
      },
    );
    if (settled)
      await publishEvent("project.updated", { projectId: target.projectId });
  }
  return true;
}
