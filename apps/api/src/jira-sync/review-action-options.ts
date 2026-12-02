import { z } from "zod";

const itemId = z.string().min(1).max(64);
const dispositions = z.record(itemId, z.enum(["retry", "discard"]));
export type JiraReviewAction = "retry" | "discard";

export function jiraReviewDecisions(payload: Record<string, unknown>) {
  return dispositions.safeParse(payload.reviewDecisions).data ?? {};
}

export function jiraBootstrapReviewTaskIds(payload: Record<string, unknown>) {
  const ids = z.array(itemId).max(50).safeParse(payload.taskIds).data ?? [];
  const outcomes =
    z
      .array(z.object({ taskId: itemId, state: z.string() }))
      .max(50)
      .safeParse(payload.outcomes).data ?? [];
  const confirmed = new Set(
    outcomes
      .filter(({ state }) => state === "confirmed")
      .map(({ taskId }) => taskId),
  );
  const decisions = jiraReviewDecisions(payload);
  return ids.filter(
    (id) => !confirmed.has(id) && !Object.hasOwn(decisions, id),
  );
}

export function jiraCreateCanRetry(
  type: string,
  payload: Record<string, unknown>,
) {
  return (
    ["create_issue", "bootstrap_export", "push_comment"].includes(type) &&
    typeof payload.reviewRetryOf !== "string" &&
    payload.requiresLegacyReview !== true
  );
}
