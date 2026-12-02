import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import db, { schema } from "../database";
import { publishEvent } from "../events";

const pairing = schema.jiraProjectSyncTable;
const job = schema.jiraJobTable;
const owner = schema.projectIssueProviderTable;
const connection = schema.jiraConnectionTable;

export async function requestJiraBoardRepair(input: {
  projectId: string;
  pairingId: string;
  actorId: string;
}) {
  const { projectId, pairingId, actorId } = input;
  const request = await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        generation: pairing.generation,
        workspaceId: pairing.workspaceId,
      })
      .from(pairing)
      .innerJoin(owner, eq(owner.projectId, pairing.projectId))
      .innerJoin(connection, eq(connection.id, pairing.connectionId))
      .where(
        and(
          eq(pairing.id, pairingId),
          eq(pairing.projectId, projectId),
          eq(pairing.state, "active"),
          eq(pairing.visibilityGate, "open"),
          eq(owner.provider, "jira"),
          eq(connection.state, "active"),
        ),
      )
      .for("update", { of: pairing });
    if (!target)
      throw new HTTPException(409, { message: "Jira pairing is not active" });
    const [running] = await tx
      .select({ id: job.id })
      .from(job)
      .where(
        and(
          eq(job.projectSyncId, pairingId),
          eq(job.generation, target.generation),
          eq(job.type, "repair_board"),
          inArray(job.state, ["pending", "running"]),
        ),
      )
      .limit(1);
    if (running) return { id: running.id, created: false };

    const [requested] = await tx
      .insert(job)
      .values({
        projectSyncId: pairingId,
        generation: target.generation,
        type: "repair_board",
        aggregateKey: JSON.stringify(["repair", pairingId]),
        payload: { phase: "board" },
      })
      .returning({ id: job.id });
    if (!requested) throw new Error("Jira repair could not be queued");
    await recordAdminAction(
      {
        actorUserId: actorId,
        action: "jira.repair_requested",
        targetType: "project",
        targetId: projectId,
        metadata: {
          workspaceId: target.workspaceId,
          pairingId,
          repairId: requested.id,
        },
      },
      tx,
    );
    return { id: requested.id, created: true };
  });
  if (request.created) await publishEvent("project.updated", { projectId });
  return { repairId: request.id };
}
