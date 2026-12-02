import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import db, { schema } from "../database";
import { resolveFileSecret } from "../utils/file-secret";
import {
  jiraCreateMarker,
  matchesJiraCreateMarker,
  readJiraCreateEvidence,
} from "./issue-create-correlation";
import { jiraReviewDecisions } from "./review-action-options";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const attempt = z.object({
  taskId: z.string(),
  attemptId: z.string(),
  correlationId: z.string(),
});

export async function readRetiredIssueCreate(input: {
  cloudId: string;
  issueId: string;
  accessToken: string;
}) {
  const base = eq(pairing.cloudId, input.cloudId);
  const disconnectedAttempt = and(
    eq(pairing.state, "disconnected"),
    inArray(job.operationState, ["in_flight", "outcome_unknown"]),
  );
  const [known] = await db
    .select({ id: job.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(
      and(
        base,
        or(
          sql`${job.payload}->'lateCreations' ? ${"issue:" + input.issueId}`,
          and(
            inArray(job.type, [
              "verify_created_issue",
              "bootstrap_export_verify",
            ]),
            or(
              eq(job.operationState, "retired"),
              and(eq(pairing.state, "disconnected"), ne(job.state, "done")),
            ),
            sql`${job.payload}->>'issueId' = ${input.issueId}`,
          ),
        ),
      ),
    )
    .limit(1);
  if (known) return known.id;

  const retired = and(
    base,
    inArray(job.type, ["create_issue", "bootstrap_export"]),
    or(isNotNull(sql`${job.payload}->'reviewDecisions'`), disconnectedAttempt),
    isNotNull(
      sql`coalesce(${job.payload}->'attemptId', ${job.payload}->'attempts')`,
    ),
  );
  const [history] = await db
    .select({ id: job.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(retired)
    .limit(1);
  if (!history) return;

  const secret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  if (!secret) throw new Error("Jira create evidence secret is unavailable");
  const evidence = await readJiraCreateEvidence({
    ...input,
    requireEvidenceAccess: true,
  });
  if (!evidence) return;
  const { marker, creatorId, createdAt, projectId } = evidence;
  if (
    !matchesJiraCreateMarker(
      marker,
      jiraCreateMarker(
        secret,
        {
          cloudId: input.cloudId,
          pairingId: marker.pairingId,
          projectId,
        },
        marker.attemptId,
        marker.correlationId,
      ),
    )
  )
    return;
  const [original] = await db
    .select({
      id: job.id,
      payload: job.payload,
      type: job.type,
      disconnected: sql<boolean>`coalesce(${disconnectedAttempt}, false)`,
    })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(
      and(
        retired,
        eq(pairing.id, marker.pairingId),
        sql`coalesce(${job.payload}->>'jiraProjectId', ${pairing.jiraProjectId}) = ${projectId}`,
        sql`(${job.payload}->>'attemptId' = ${marker.attemptId}
        or ${job.payload}->'attempts' @> jsonb_build_array(jsonb_build_object('attemptId', ${marker.attemptId}::text)))`,
      ),
    )
    .limit(1);
  if (
    !original ||
    original.payload.creatorId !== creatorId ||
    typeof original.payload.attemptedAt !== "number" ||
    !Number.isFinite(createdAt) ||
    createdAt < original.payload.attemptedAt - 10_000 ||
    createdAt > original.payload.attemptedAt + 120_000
  )
    return;
  const attempts =
    z
      .array(attempt)
      .max(50)
      .safeParse(
        original.type === "bootstrap_export"
          ? original.payload.attempts
          : [original.payload],
      ).data ?? [];
  const matched = attempts.find(
    (entry) =>
      entry.attemptId === marker.attemptId &&
      entry.correlationId === marker.correlationId,
  );
  if (
    matched &&
    (original.disconnected ||
      Object.hasOwn(jiraReviewDecisions(original.payload), matched.taskId))
  )
    return original.id;
}
