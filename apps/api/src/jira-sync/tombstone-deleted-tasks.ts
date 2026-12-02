import { and, inArray, isNull } from "drizzle-orm";
import type db from "../database";
import { jiraIssueLinkTable } from "../database/schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function tombstoneDeletedJiraTasks(
  tx: Transaction,
  taskIds: string[],
) {
  const links = await tx
    .update(jiraIssueLinkTable)
    .set({ tombstonedAt: new Date(), visibility: "hidden", verifiedAt: null })
    .where(
      and(
        inArray(jiraIssueLinkTable.taskId, taskIds),
        isNull(jiraIssueLinkTable.tombstonedAt),
      ),
    )
    .returning({ taskId: jiraIssueLinkTable.taskId });
  return new Set(links.map(({ taskId }) => taskId));
}
