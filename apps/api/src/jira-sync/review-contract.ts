import { z } from "../openapi";

export const jiraReviewId = z.string().min(1).max(64);
export const jiraReviewCandidateId = z.string().regex(/^[1-9]\d{0,19}$/);
export const jiraReviewCandidateKind = z.enum(["issue", "comment"]);
export const jiraReviewEntry = z.object({
  id: jiraReviewId,
  type: z.string(),
  reason: z.string().nullable(),
  taskId: jiraReviewId.nullable(),
  taskIds: z.array(jiraReviewId).max(50),
  canRetry: z.boolean(),
  candidateKind: jiraReviewCandidateKind.nullable(),
  verification: z.enum(["pending", "running", "done", "failed"]).nullable(),
});
