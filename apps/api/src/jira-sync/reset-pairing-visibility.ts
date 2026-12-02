import { and, eq, inArray } from "drizzle-orm";
import type db from "../database";
import {
  jiraCommentLinkTable as comment,
  jiraIssueLinkTable as link,
} from "../database/schema";

export async function resetJiraPairingVisibility(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  pairingId: string,
) {
  const issueLinks = tx
    .select({ id: link.id })
    .from(link)
    .where(eq(link.projectSyncId, pairingId));
  await tx
    .update(link)
    .set({ visibility: "unknown", verifiedAt: null })
    .where(eq(link.projectSyncId, pairingId));
  await tx
    .update(comment)
    .set({ visibility: "unknown", verifiedAt: null })
    .where(
      and(eq(comment.origin, "jira"), inArray(comment.issueLinkId, issueLinks)),
    );
}
