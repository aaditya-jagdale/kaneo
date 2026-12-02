import { and, eq, inArray, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { JiraWebhookMaintenanceError } from "./webhook-renewal-api";
import { getJiraAccessToken } from "./access-token";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;

export async function cleanupJiraPairingWebhook(target: {
  id: string;
  connectionId: string;
  workspaceId: string;
  cloudId: string;
  webhookId: string | null;
}) {
  const { webhookId } = target;
  if (!webhookId) return { webhookCleanupPending: false };
  try {
    await deleteJiraPairingWebhook({ ...target, webhookId });
    await db.transaction(async (tx) => {
      const [cleared] = await tx
        .update(pairing)
        .set({ webhookId: null, webhookExpiresAt: null })
        .where(
          and(
            eq(pairing.id, target.id),
            inArray(pairing.state, ["paused", "disconnected"]),
            eq(pairing.webhookId, webhookId),
          ),
        )
        .returning({ id: pairing.id });
      if (cleared)
        await tx
          .update(job)
          .set({ state: "done", lastErrorCode: null })
          .where(
            and(
              eq(job.projectSyncId, target.id),
              eq(job.type, "cleanup_webhook"),
              inArray(job.state, ["pending", "needs_review"]),
              sql`${job.payload}->>'webhookId' = ${webhookId}`,
            ),
          );
    });
    return { webhookCleanupPending: false };
  } catch {
    return { webhookCleanupPending: true };
  }
}

export async function deleteJiraPairingWebhook(target: {
  connectionId: string;
  workspaceId: string;
  cloudId: string;
  webhookId: string;
}) {
  return deleteJiraWebhooks(target, [Number(target.webhookId)]);
}

export async function deleteJiraWebhooks(
  target: { connectionId: string; workspaceId: string; cloudId: string },
  webhookIds: number[],
) {
  if (
    !webhookIds.length ||
    webhookIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
  )
    throw new Error();
  const accessToken = await getJiraAccessToken(
    target.connectionId,
    target.workspaceId,
  );
  const response = await withoutOutboundTelemetry(() =>
    fetch(
      "https://api.atlassian.com/ex/jira/" +
        encodeURIComponent(target.cloudId) +
        "/rest/api/3/webhook",
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ webhookIds }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      },
    ),
  );
  void response.body?.cancel().catch(() => {});
  if (response.status !== 202 && response.status !== 204)
    throw new JiraWebhookMaintenanceError(
      response.status,
      response.headers.get("Retry-After"),
    );
}
