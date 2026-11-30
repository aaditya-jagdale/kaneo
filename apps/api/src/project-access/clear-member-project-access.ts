import { and, eq, inArray } from "drizzle-orm";
import db, { schema } from "../database";
import type { DbOrTx } from "./db-or-tx";

export async function clearMemberProjectAccess(
  workspaceId: string,
  userId: string | string[],
  database: DbOrTx = db,
): Promise<void> {
  const userIds = typeof userId === "string" ? [userId] : userId;
  await database
    .delete(schema.workspaceMemberProjectTable)
    .where(
      and(
        eq(schema.workspaceMemberProjectTable.workspaceId, workspaceId),
        inArray(schema.workspaceMemberProjectTable.userId, userIds),
      ),
    );
  await database
    .delete(schema.workspaceMemberAccessTable)
    .where(
      and(
        eq(schema.workspaceMemberAccessTable.workspaceId, workspaceId),
        inArray(schema.workspaceMemberAccessTable.userId, userIds),
      ),
    );
}
