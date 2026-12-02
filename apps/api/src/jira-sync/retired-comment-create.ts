import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { resolveFileSecret } from "../utils/file-secret";
import {
  jiraCommentCreateEvidenceMatches,
  jiraCommentMarker,
  readJiraCommentCreateEvidence,
} from "./post-jira-comment";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;

export async function readRetiredCommentCreate(input: {
  cloudId: string;
  issueId: string;
  commentId: string;
  accessToken: string;
}) {
  const retired = and(
    eq(pairing.cloudId, input.cloudId),
    eq(job.type, "push_comment"),
    or(
      eq(job.operationState, "retired"),
      and(
        eq(pairing.state, "disconnected"),
        inArray(job.operationState, ["in_flight", "outcome_unknown"]),
      ),
    ),
    eq(job.aggregateKey, JSON.stringify([input.cloudId, input.issueId])),
    isNotNull(sql`${job.payload}->>'attemptId'`),
  );
  const [known] = await db
    .select({ id: job.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(
      and(
        retired,
        or(
          sql`${job.payload}->'lateCreations' ? ${"comment:" + input.commentId}`,
          sql`${job.payload}->>'knownJiraCommentId' = ${input.commentId}`,
        ),
      ),
    )
    .limit(1);
  if (known) return known.id;
  const [history] = await db
    .select({ pairingId: pairing.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(retired)
    .limit(1);
  if (!history) return;
  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) throw new Error("Jira create evidence secret is unavailable");
  const evidence = await readJiraCommentCreateEvidence({
    ...input,
    pairingId: history.pairingId,
    requireEvidenceAccess: true,
  });
  if (!evidence) return;
  const [original] = await db
    .select({ id: job.id, payload: job.payload, pairingId: pairing.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(
      and(
        retired,
        sql`${job.payload}->>'attemptId' = ${evidence.marker.attemptId}`,
      ),
    )
    .limit(1);
  if (!original) return;
  const { creatorId, attemptedAt, correlationId, attemptId } = original.payload;
  if (
    typeof creatorId !== "string" ||
    typeof attemptedAt !== "number" ||
    typeof correlationId !== "string" ||
    typeof attemptId !== "string"
  )
    return;
  if (
    jiraCommentCreateEvidenceMatches(
      evidence,
      jiraCommentMarker(
        secret,
        {
          ...input,
          pairingId: original.pairingId,
        },
        attemptId,
        correlationId,
      ),
      creatorId,
      attemptedAt,
    )
  )
    return original.id;
}
