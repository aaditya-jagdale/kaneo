import { and, eq, inArray, ne, notExists, or } from "drizzle-orm";
import db, { schema } from "../database";

const job = schema.jiraJobTable;
const link = schema.jiraIssueLinkTable;
const pairing = schema.jiraProjectSyncTable;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function unresolvedCreateMayOwnIssue(
  source: typeof db | Transaction,
  pairingId: string,
  cloudId: string,
  issueId: string,
) {
  const [unresolved] = await source
    .select({ id: job.id })
    .from(job)
    .innerJoin(pairing, eq(pairing.id, job.projectSyncId))
    .where(
      and(
        eq(pairing.cloudId, cloudId),
        ne(pairing.state, "disconnected"),
        inArray(job.type, ["create_issue", "bootstrap_export"]),
        or(
          eq(job.operationState, "in_flight"),
          eq(job.operationState, "outcome_unknown"),
        ),
        notExists(
          source
            .select({ id: link.id })
            .from(link)
            .where(
              and(
                eq(link.projectSyncId, pairingId),
                eq(link.jiraIssueId, issueId),
              ),
            ),
        ),
      ),
    )
    .limit(1);
  return Boolean(unresolved);
}
