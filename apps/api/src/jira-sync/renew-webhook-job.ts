import { and, eq } from "drizzle-orm";
import { schema } from "../database";
import { publishEvent } from "../events";
import { resolveFileSecret } from "../utils/file-secret";
import { getJiraAccessToken } from "./access-token";
import { claimJiraJob } from "./claim-job";
import { readJiraRefreshTarget } from "./refresh-target";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import { jiraWebhookBinding } from "./webhook-binding";
import {
  jiraWebhookMaintenance,
  JiraWebhookMaintenanceError,
} from "./webhook-renewal-api";

const pairing = schema.jiraProjectSyncTable;
const RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export async function runJiraWebhookRenewal(workerId: string) {
  const callbackSecret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  const origin = process.env.JIRA_WEBHOOK_ORIGIN;
  if (!callbackSecret || !origin || !URL.canParse(origin)) return false;
  const callback = new URL(origin);
  if (callback.protocol !== "https:" || callback.href !== callback.origin + "/")
    return false;

  const claim = await claimJiraJob(workerId, ["renew_webhook"]);
  if (!claim) return false;
  const target = await readJiraRefreshTarget(claim);
  const webhookId = Number(target?.webhookId);
  if (
    !target ||
    !Number.isSafeInteger(webhookId) ||
    webhookId <= 0 ||
    claim.payload.webhookId !== target.webhookId
  ) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "webhook_renewal_stale",
    });
    return true;
  }

  const priorExpiry = target.webhookExpiresAt?.getTime() ?? 0;
  const isExtended = (date: Date | null) =>
    date !== null &&
    date.getTime() > Math.max(priorExpiry, Date.now() + RENEWAL_WINDOW_MS);
  try {
    const token = await getJiraAccessToken(
      target.connectionId,
      target.workspaceId,
    );
    const binding = jiraWebhookBinding(
      callbackSecret,
      target.id,
      target.webhookGeneration,
    );
    const expectedUrl =
      callback.origin + "/api/jira/webhooks/" + target.id + "/" + binding;
    const remote = jiraWebhookMaintenance(
      target.cloudId,
      token,
      webhookId,
      expectedUrl,
    );
    let expiresAt = await remote.observedExpiration();
    if (expiresAt && !isExtended(expiresAt)) {
      if (!(await beginJiraWrite(claim))) return true;
      await remote.refresh();
      expiresAt = await remote.observedExpiration();
    }
    if (!expiresAt) {
      const settled = await settleJiraJob(claim, {
        state: "needs_review",
        operationState: "failed",
        lastErrorCode: "webhook_registration_unverified",
      });
      if (settled)
        await publishEvent("project.updated", { projectId: target.projectId });
      return true;
    }
    if (!isExtended(expiresAt))
      throw new Error("Jira webhook expiration did not advance");
    const settled = await settleJiraJob(
      claim,
      { state: "done", operationState: "confirmed" },
      async (tx) => {
        await tx
          .update(pairing)
          .set({ webhookExpiresAt: expiresAt })
          .where(
            and(
              eq(pairing.id, target.id),
              eq(pairing.webhookGeneration, target.webhookGeneration),
              eq(pairing.webhookId, String(webhookId)),
            ),
          );
      },
    );
    if (settled)
      await publishEvent("project.updated", { projectId: target.projectId });
  } catch (error) {
    const permanent =
      error instanceof JiraWebhookMaintenanceError &&
      [400, 401, 403, 404].includes(error.status);
    const retry =
      error instanceof JiraWebhookMaintenanceError ? error.retryAfter : null;
    const retryAt =
      retry && /^\d+$/.test(retry)
        ? Date.now() + Number(retry) * 1000
        : Date.parse(retry ?? "");
    const backoff = Math.min(60, 2 ** claim.attempts) * 60_000;
    const settled = await settleJiraJob(
      claim,
      permanent || claim.attempts >= 8
        ? {
            state: "needs_review",
            operationState: "failed",
            lastErrorCode: "webhook_renewal_failed",
          }
        : {
            state: "pending",
            operationState: "prepared",
            lastErrorCode: "webhook_renewal_unavailable",
            runAt: new Date(
              Math.max(
                Date.now() + backoff + Math.floor(Math.random() * 30_000),
                Number.isFinite(retryAt) ? retryAt : 0,
              ),
            ),
          },
    );
    if (settled)
      await publishEvent("project.updated", { projectId: target.projectId });
  }
  return true;
}
