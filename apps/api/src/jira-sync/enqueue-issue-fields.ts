import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type db from "../database";
import {
  jiraIssueLinkTable as link,
  jiraJobTable as job,
  jiraProjectSyncTable as pairing,
  projectIssueProviderTable as owner,
} from "../database/schema";
import type { JiraIssueField } from "./issue-fields";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function enqueueJiraIssueFields(
  tx: Transaction,
  taskId: string,
  projectId: string,
  fields: (JiraIssueField | "status")[],
) {
  if (!fields.length) return;
  const [target] = await tx
    .select({
      linkId: link.id,
      issueId: link.jiraIssueId,
      pairingId: pairing.id,
      generation: pairing.generation,
      cloudId: pairing.cloudId,
    })
    .from(owner)
    .innerJoin(pairing, eq(pairing.projectId, owner.projectId))
    .innerJoin(link, eq(link.projectSyncId, pairing.id))
    .where(
      and(
        eq(owner.projectId, projectId),
        eq(owner.provider, "jira"),
        inArray(pairing.state, ["active", "bootstrapping", "paused"]),
        eq(link.taskId, taskId),
        isNull(link.tombstonedAt),
      ),
    );
  if (!target) return;

  const nextRevision = sql`${link.revision} + 1`;
  const entries = sql.join(
    fields.map((field) => sql`${field}::text, (${nextRevision})::text`),
    sql`, `,
  );
  const [updated] = await tx
    .update(link)
    .set({
      revision: nextRevision,
      fieldRevisions: sql`${link.fieldRevisions} || jsonb_build_object(${entries})`,
    })
    .where(and(eq(link.id, target.linkId), isNull(link.tombstonedAt)))
    .returning({ revision: link.revision });
  if (!updated) return;

  const revision = updated.revision.toString();
  await tx.insert(job).values(
    fields.map((field) => ({
      projectSyncId: target.pairingId,
      generation: target.generation,
      type: field === "status" ? "transition_issue" : "push_issue",
      aggregateKey: JSON.stringify([target.cloudId, target.issueId]),
      dedupeKey: JSON.stringify([
        field === "status" ? "transition_issue" : "push_issue",
        target.pairingId,
        target.generation,
        target.linkId,
        field,
        revision,
      ]),
      payload: { taskId, issueId: target.issueId, field, revision },
    })),
  );
}
