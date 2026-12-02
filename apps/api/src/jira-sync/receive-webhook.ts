import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { verify } from "hono/jwt";
import db, { schema } from "../database";
import { resolveFileSecret } from "../utils/file-secret";
import { enqueueJiraCommentRecovery } from "./enqueue-comment-recovery";
import { snapshotJiraBootstrapExports } from "./snapshot-bootstrap-exports";
import { matchesJiraWebhookBinding } from "./webhook-binding";

export const issueWebhookEvents = [
  "jira:issue_created",
  "jira:issue_updated",
  "jira:issue_deleted",
] as const;
export const commentWebhookEvents = [
  "comment_created",
  "comment_updated",
  "comment_deleted",
] as const;

export async function receiveJiraWebhook({
  pairingId,
  binding,
  authorization,
  deliveryId,
  event,
}: {
  pairingId: string;
  binding: string;
  authorization?: string;
  deliveryId: string;
  event: {
    webhookEvent:
      | (typeof issueWebhookEvents)[number]
      | (typeof commentWebhookEvents)[number];
    matchedWebhookIds: number[];
    issue: { id: string };
    comment?: { id: string };
  };
}) {
  const callbackSecret = resolveFileSecret("JIRA_WEBHOOK_SECRET");
  const clientSecret = resolveFileSecret("JIRA_OAUTH_CLIENT_SECRET");
  if (!callbackSecret || !clientSecret) {
    throw new HTTPException(404, { message: "Webhook unavailable" });
  }

  const token = /^Bearer ([\w.-]{1,4096})$/i.exec(authorization ?? "")?.[1];
  try {
    if (!token) throw new Error("Missing bearer token");
    await verify(token, clientSecret, "HS256");
  } catch {
    throw new HTTPException(401, { message: "Invalid Jira webhook signature" });
  }

  const comment = "comment" in event ? event.comment : undefined;
  const pairing = schema.jiraProjectSyncTable;
  const connection = schema.jiraConnectionTable;
  const project = schema.projectTable;
  const workspace = schema.workspaceTable;
  const job = schema.jiraJobTable;
  try {
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select({
          cloudId: pairing.cloudId,
          projectId: pairing.projectId,
          workspaceId: pairing.workspaceId,
          state: pairing.state,
          approvedAt: pairing.approvedAt,
          bootstrapCheckpoint: pairing.bootstrapCheckpoint,
          restarting: sql<boolean>`coalesce(${pairing.bootstrapCheckpoint}->>'restart' = 'true', false)`,
          resuming: sql<boolean>`coalesce(${pairing.bootstrapCheckpoint}->>'resume' = 'true', false)`,
          resumeVerified: sql<boolean>`${pairing.bootstrapCheckpoint}->>'verifiedAt' is not null`,
          generation: pairing.generation,
          webhookGeneration: pairing.webhookGeneration,
          webhookId: pairing.webhookId,
        })
        .from(pairing)
        .innerJoin(connection, eq(connection.id, pairing.connectionId))
        .innerJoin(project, eq(project.id, pairing.projectId))
        .innerJoin(workspace, eq(workspace.id, pairing.workspaceId))
        .where(
          and(
            eq(pairing.id, pairingId),
            inArray(pairing.state, ["bootstrapping", "active"]),
            eq(connection.state, "active"),
            isNull(project.archivedAt),
            isNull(workspace.archivedAt),
          ),
        )
        .for("update", { of: pairing });

      if (
        !target ||
        !matchesJiraWebhookBinding(
          binding,
          callbackSecret,
          pairingId,
          target.webhookGeneration,
        )
      ) {
        return false;
      }

      if (!target.webhookId) {
        if (target.state === "bootstrapping" && target.approvedAt) {
          throw new HTTPException(503, {
            message: "Jira webhook registration is pending",
          });
        }
        return false;
      }
      if (
        !event.matchedWebhookIds.some((id) => String(id) === target.webhookId)
      )
        return false;

      await tx
        .update(pairing)
        .set({ lastWebhookAt: sql`(clock_timestamp() AT TIME ZONE 'utc')` })
        .where(eq(pairing.id, pairingId));

      if (
        target.state === "bootstrapping" &&
        target.approvedAt &&
        target.resuming &&
        !target.resumeVerified
      ) {
        await tx
          .update(pairing)
          .set({
            bootstrapCheckpoint: sql`${pairing.bootstrapCheckpoint} || jsonb_build_object('verifiedAt', clock_timestamp())`,
          })
          .where(eq(pairing.id, pairingId));
        await tx
          .insert(job)
          .values({
            type: "activate_bootstrap",
            projectSyncId: pairingId,
            generation: target.generation,
            aggregateKey: JSON.stringify([
              "resume",
              pairingId,
              target.generation,
            ]),
            dedupeKey: JSON.stringify([
              "activate_bootstrap",
              pairingId,
              target.generation,
            ]),
          })
          .onConflictDoNothing({ target: job.dedupeKey });
      }

      if (
        target.state === "bootstrapping" &&
        target.approvedAt &&
        (!target.bootstrapCheckpoint || target.restarting)
      ) {
        await snapshotJiraBootstrapExports(tx, {
          pairingId,
          generation: target.generation,
          projectId: target.projectId,
          workspaceId: target.workspaceId,
        });
        await tx
          .update(pairing)
          .set({
            bootstrapCheckpoint: sql`(coalesce(${pairing.bootstrapCheckpoint}, '{}'::jsonb) - 'restart') || jsonb_build_object('verifiedAt', clock_timestamp())`,
          })
          .where(eq(pairing.id, pairingId));
        await tx
          .insert(job)
          .values({
            type: "bootstrap_import",
            projectSyncId: pairingId,
            generation: target.generation,
            aggregateKey: JSON.stringify(["bootstrap", pairingId]),
            dedupeKey: JSON.stringify([
              "bootstrap_import",
              pairingId,
              target.generation,
            ]),
          })
          .onConflictDoNothing({ target: job.dedupeKey });
      }

      await tx
        .insert(job)
        .values({
          type: comment ? "refresh_comment" : "refresh_issue",
          projectSyncId: pairingId,
          generation: target.generation,
          aggregateKey: JSON.stringify([target.cloudId, event.issue.id]),
          dedupeKey: JSON.stringify([
            pairingId,
            target.webhookGeneration,
            deliveryId,
          ]),
          payload: {
            issueId: event.issue.id,
            event: event.webhookEvent,
            ...(comment && { commentId: comment.id }),
          },
        })
        .onConflictDoNothing({ target: job.dedupeKey });
      if (event.webhookEvent === "jira:issue_created") {
        const [unresolved] = await tx
          .select({ id: job.id })
          .from(job)
          .where(
            and(
              eq(job.projectSyncId, pairingId),
              eq(job.generation, target.generation),
              inArray(job.type, ["create_issue", "bootstrap_export"]),
              inArray(job.operationState, ["in_flight", "outcome_unknown"]),
            ),
          )
          .limit(1);
        if (unresolved)
          await tx
            .insert(job)
            .values({
              type: "recover_issue_create",
              projectSyncId: pairingId,
              generation: target.generation,
              aggregateKey: JSON.stringify([target.cloudId, event.issue.id]),
              dedupeKey: JSON.stringify([
                "recover_issue_create",
                pairingId,
                target.generation,
                event.issue.id,
              ]),
              payload: { issueId: event.issue.id },
            })
            .onConflictDoNothing({ target: job.dedupeKey });
      }
      if (event.webhookEvent === "comment_created" && comment) {
        const aggregateKey = JSON.stringify([target.cloudId, event.issue.id]);
        const [unresolved] = await tx
          .select({ id: job.id })
          .from(job)
          .where(
            and(
              eq(job.projectSyncId, pairingId),
              eq(job.generation, target.generation),
              eq(job.type, "push_comment"),
              eq(job.aggregateKey, aggregateKey),
              inArray(job.operationState, ["in_flight", "outcome_unknown"]),
            ),
          )
          .limit(1);
        if (unresolved)
          await enqueueJiraCommentRecovery(tx, {
            pairingId,
            generation: target.generation,
            aggregateKey,
            issueId: event.issue.id,
            pushJobId: unresolved.id,
            jiraCommentId: comment.id,
            deliveryId,
          });
      }
      return true;
    });
  } catch {
    throw new HTTPException(503, {
      message: "Jira webhook could not be recorded",
    });
  }
}
