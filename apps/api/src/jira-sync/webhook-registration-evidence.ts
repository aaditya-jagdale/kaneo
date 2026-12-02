import { createHash } from "node:crypto";
import { z } from "zod";
import { resolveFileSecret } from "../utils/file-secret";
import { jiraWebhookBinding } from "./webhook-binding";

export const webhookRegistrationEvidence = z.object({
  callbackHash: z.string().regex(/^[a-f0-9]{64}$/),
  webhookGeneration: z.number().int().positive(),
  jqlFilter: z.string().min(1).max(4096),
});

export function readJiraWebhookCallbackConfig() {
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  const raw = process.env.JIRA_WEBHOOK_ORIGIN;
  if (!secret || !raw || !URL.canParse(raw)) return;
  const origin = new URL(raw);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/")
    return;
  return { origin: origin.origin, secret };
}

export function jiraWebhookRegistrationUrl(
  pairing: { id: string; webhookGeneration: number },
  config: NonNullable<ReturnType<typeof readJiraWebhookCallbackConfig>>,
) {
  return (
    config.origin +
    "/api/jira/webhooks/" +
    pairing.id +
    "/" +
    jiraWebhookBinding(config.secret, pairing.id, pairing.webhookGeneration)
  );
}

export function jiraWebhookCallbackHash(url: string) {
  return createHash("sha256").update(url).digest("hex");
}
