import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { getJiraAccessToken } from "./access-token";
import { enqueueJiraWebhookRegistrationRecovery } from "./enqueue-webhook-recovery";
import { claimJiraJob } from "./claim-job";
import { readJiraBoardScope } from "./read-board-scope";
import { commentWebhookEvents, issueWebhookEvents } from "./receive-webhook";
import { beginJiraWrite, settleJiraJob } from "./settle-job";
import {
  jiraWebhookRegistrationUrl,
  readJiraWebhookCallbackConfig,
  jiraWebhookCallbackHash,
} from "./webhook-registration-evidence";

const WEBHOOK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const pairing = schema.jiraProjectSyncTable;
const registration = z.object({
  webhookRegistrationResult: z.tuple([
    z.object({
      createdWebhookId: z.number().int().positive().optional(),
      errors: z.array(z.string()).optional(),
    }),
  ]),
});

export async function runJiraWebhookRegistration(workerId: string) {
  const callback = readJiraWebhookCallbackConfig();
  if (!callback) return false;

  const claim = await claimJiraJob(workerId, ["register_webhook"]);
  if (!claim) return false;
  const [target] = await db
    .select()
    .from(pairing)
    .where(
      and(
        eq(pairing.id, claim.projectSyncId),
        eq(pairing.generation, claim.generation),
      ),
    );
  if (!target) return true;
  if (target.webhookId) {
    await settleJiraJob(claim, { state: "done", operationState: "confirmed" });
    return true;
  }

  let scope: Awaited<ReturnType<typeof readJiraBoardScope>>;
  let token: string;
  try {
    token = await getJiraAccessToken(target.connectionId, target.workspaceId);
    scope = await readJiraBoardScope(target, token);
  } catch (error) {
    await settleJiraJob(
      claim,
      error instanceof HTTPException && [403, 409].includes(error.status)
        ? { state: "needs_review", lastErrorCode: "webhook_scope_changed" }
        : {
            state: "pending",
            runAt: new Date(Date.now() + 30_000),
            lastErrorCode: "webhook_scope_unavailable",
          },
    );
    return true;
  }
  if (scope.hash !== target.approvedScopeHash) {
    await settleJiraJob(claim, {
      state: "failed",
      lastErrorCode: "webhook_scope_changed",
      operationState: "failed",
    });
    return true;
  }

  const url = jiraWebhookRegistrationUrl(target, callback);
  const endpoint =
    "https://api.atlassian.com/ex/jira/" +
    encodeURIComponent(target.cloudId) +
    "/rest/api/3/webhook";
  const jqlFilter = "project IN (" + scope.projectIds.join(",") + ")";
  if (
    !(await beginJiraWrite(claim, {
      callbackHash: jiraWebhookCallbackHash(url),
      webhookGeneration: target.webhookGeneration,
      jqlFilter,
    }))
  )
    return true;
  const webhookExpiresAt = new Date(Date.now() + WEBHOOK_LIFETIME_MS);
  let id: number;
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          url,
          webhooks: [
            {
              jqlFilter,
              events: [...issueWebhookEvents, ...commentWebhookEvents],
            },
          ],
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (!response.ok) void response.body?.cancel().catch(() => {});
    if ([400, 401, 403, 404].includes(response.status)) {
      await settleJiraJob(claim, {
        state: "failed",
        lastErrorCode: "webhook_registration_rejected",
        operationState: "failed",
      });
      return true;
    }
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const retryAt =
        retry && /^\d+$/.test(retry)
          ? Date.now() + Number(retry) * 1000
          : Date.parse(retry ?? "");
      await settleJiraJob(claim, {
        state: "pending",
        runAt: new Date(
          Math.max(
            Date.now() + 1_000,
            Number.isFinite(retryAt) ? retryAt : Date.now() + 30_000,
          ),
        ),
        lastErrorCode: "webhook_rate_limited",
        operationState: "prepared",
      });
      return true;
    }
    if (!response.ok) throw new Error();
    const [result] = registration.parse(
      await readBoundedJson(response, 64 * 1024),
    ).webhookRegistrationResult;
    if (result.errors?.length && result.createdWebhookId === undefined) {
      await settleJiraJob(claim, {
        state: "failed",
        lastErrorCode: "webhook_registration_rejected",
        operationState: "failed",
      });
      return true;
    }
    if (!result.createdWebhookId) throw new Error();
    id = result.createdWebhookId;
  } catch {
    await settleJiraJob(
      claim,
      {
        state: "needs_review",
        lastErrorCode: "webhook_registration_unconfirmed",
        operationState: "outcome_unknown",
      },
      (tx) => enqueueJiraWebhookRegistrationRecovery(tx, claim),
    );
    return true;
  }
  await settleJiraJob(
    claim,
    { state: "done", operationState: "confirmed" },
    async (tx) => {
      await tx
        .update(pairing)
        .set({ webhookId: String(id), webhookExpiresAt })
        .where(eq(pairing.id, target.id));
    },
  );
  return true;
}
