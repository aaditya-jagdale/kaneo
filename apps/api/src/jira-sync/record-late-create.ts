import { and, eq, sql } from "drizzle-orm";
import { recordAdminAction } from "../admin/audit/record-admin-action";
import {
  jiraJobTable as job,
  jiraProjectSyncTable as pairing,
} from "../database/schema";
import { publishEvent } from "../events";
import { type JiraClaim, settleJiraJob } from "./settle-job";

export async function settleLateJiraCreate(
  claim: JiraClaim,
  input: { originalId: string; candidateId: string; kind: "issue" | "comment" },
) {
  let projectId: string | undefined;
  const settled = await settleJiraJob(claim, { state: "done" }, async (tx) => {
    const key = input.kind + ":" + input.candidateId;
    const [stored] = await tx
      .update(job)
      .set({
        state: sql`case when ${job.state} = 'done' then 'needs_review' else ${job.state} end`,
        lastErrorCode: sql`case when ${job.state} = 'done' then 'late_create_detected' else ${job.lastErrorCode} end`,
        payload: sql`jsonb_set(${job.payload}, '{lateCreations}', coalesce(${job.payload}->'lateCreations', '{}'::jsonb) || jsonb_build_object(${key}::text, true), true)`,
      })
      .where(
        and(
          eq(job.id, input.originalId),
          sql`not coalesce((${job.payload}->'lateCreations') ? ${key}, false)`,
        ),
      )
      .returning({ pairingId: job.projectSyncId });
    if (!stored) return;
    const [target] = await tx
      .select({ projectId: pairing.projectId })
      .from(pairing)
      .where(eq(pairing.id, stored.pairingId));
    if (!target) return;
    await recordAdminAction(
      {
        actorUserId: null,
        action: "jira.late_create_detected",
        targetType: "project",
        targetId: target.projectId,
        metadata: {
          jobId: input.originalId,
          candidateId: input.candidateId,
          kind: input.kind,
        },
      },
      tx,
    );
    projectId = target.projectId;
  });
  if (settled && projectId)
    await publishEvent("project.updated", { projectId });
}
