import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";

const job = schema.jiraJobTable;
const pairing = schema.jiraProjectSyncTable;
const owner = schema.projectIssueProviderTable;
const connection = schema.jiraConnectionTable;

export async function requestJiraCandidateReview(input: {
  projectId: string;
  pairingId: string;
  jobId: string;
  actorId: string;
  candidateId: string;
}) {
  const { projectId, pairingId, jobId, actorId, candidateId } = input;
  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        cloudId: pairing.cloudId,
        workspaceId: pairing.workspaceId,
        generation: pairing.generation,
        state: pairing.state,
      })
      .from(pairing)
      .innerJoin(owner, eq(owner.projectId, pairing.projectId))
      .innerJoin(connection, eq(connection.id, pairing.connectionId))
      .where(
        and(
          eq(pairing.id, pairingId),
          eq(pairing.projectId, projectId),
          inArray(pairing.state, ["active", "bootstrapping"]),
          isNotNull(pairing.approvedAt),
          isNotNull(pairing.webhookId),
          eq(owner.provider, "jira"),
          eq(connection.state, "active"),
          sql`(${pairing.state} = 'bootstrapping' or ${pairing.visibilityGate} = 'open')`,
        ),
      )
      .for("no key update", { of: pairing });
    if (!target)
      throw new HTTPException(409, {
        message: "Jira pairing must be ready to verify a candidate",
      });

    const [original] = await tx
      .select({ type: job.type, payload: job.payload })
      .from(job)
      .where(
        and(
          eq(job.id, jobId),
          eq(job.projectSyncId, pairingId),
          eq(job.generation, target.generation),
          eq(job.state, "needs_review"),
          eq(job.operationState, "outcome_unknown"),
          inArray(
            job.type,
            target.state === "active"
              ? ["create_issue", "push_comment"]
              : ["bootstrap_export"],
          ),
        ),
      )
      .for("update");
    if (!original)
      throw new HTTPException(409, {
        message: "Jira create attempt is no longer available for review",
      });

    const comment = original.type === "push_comment";
    const issueId = comment ? original.payload.issueId : candidateId;
    if (typeof issueId !== "string" || !/^[1-9]\d{0,19}$/.test(issueId))
      throw new HTTPException(409, {
        message: "Jira create attempt is missing its parent issue",
      });
    const [existing] = await tx
      .select({ payload: job.payload })
      .from(job)
      .where(
        and(
          eq(job.projectSyncId, pairingId),
          eq(job.generation, target.generation),
          inArray(job.state, ["pending", "running"]),
          sql`${job.payload}->>'reviewJobId' = ${jobId}`,
        ),
      )
      .limit(1);
    if (existing) {
      if (
        candidateId !==
        (comment ? existing.payload.jiraCommentId : existing.payload.issueId)
      ) {
        throw new HTTPException(409, {
          message: "A different Jira candidate is already being verified",
        });
      }
      return;
    }

    await tx.insert(job).values({
      projectSyncId: pairingId,
      generation: target.generation,
      aggregateKey: JSON.stringify([target.cloudId, issueId]),
      type: comment ? "recover_comment_create" : "recover_issue_create",
      payload: {
        issueId,
        reviewJobId: jobId,
        ...(comment && { pushJobId: jobId, jiraCommentId: candidateId }),
      },
    });
    await recordAdminAction(
      {
        actorUserId: actorId,
        action: "jira.candidate_verification_requested",
        targetType: "project",
        targetId: projectId,
        metadata: {
          workspaceId: target.workspaceId,
          pairingId,
          jobId,
          candidateId,
        },
      },
      tx,
    );
  });
  await publishEvent("project.updated", { projectId });
}
