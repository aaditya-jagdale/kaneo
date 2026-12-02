import { createHmac, timingSafeEqual } from "node:crypto";

export function jiraWebhookBinding(
  secret: string,
  pairingId: string,
  generation: number,
) {
  return createHmac("sha256", secret)
    .update(JSON.stringify([pairingId, generation]))
    .digest("hex");
}

export function matchesJiraWebhookBinding(
  binding: string,
  secret: string,
  pairingId: string,
  generation: number,
) {
  return timingSafeEqual(
    Buffer.from(binding, "hex"),
    Buffer.from(jiraWebhookBinding(secret, pairingId, generation), "hex"),
  );
}
