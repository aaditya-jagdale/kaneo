import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type db from "../database";
import { workspaceUserTable as member } from "../database/schema";
import { filterUsersWithProjectAccess } from "../project-access/filter-users-with-project-access";

export const jiraAccountId = z.string().regex(/^(?!-1$)[a-zA-Z0-9:_-]{1,128}$/);
export const jiraAssigneeMapping = z
  .record(jiraAccountId, z.string().min(1).max(64))
  .refine((mapping) => {
    const values = Object.values(mapping);
    return values.length <= 100 && new Set(values).size === values.length;
  }, "Map at most 100 distinct Jira accounts to distinct Kaneo members");

export function jiraAssignees(fieldMapping: unknown) {
  return (
    z
      .object({ assignee: jiraAssigneeMapping.optional() })
      .safeParse(fieldMapping).data?.assignee ?? {}
  );
}

export async function kaneoAssignableMembers(
  tx: Pick<typeof db, "select">,
  target: { workspaceId: string; projectId: string },
  ids: string[],
) {
  if (!ids.length) return new Set<string>();
  const members = await tx
    .select({ id: member.userId })
    .from(member)
    .where(
      and(
        eq(member.workspaceId, target.workspaceId),
        inArray(member.userId, ids),
      ),
    );
  return filterUsersWithProjectAccess(
    members.map(({ id }) => id),
    target.projectId,
    tx,
  );
}

export async function mappedKaneoAssignee(
  tx: Pick<typeof db, "select">,
  target: { workspaceId: string; projectId: string; fieldMapping: unknown },
  accountId: string | null | undefined,
) {
  const mapping = jiraAssignees(target.fieldMapping);
  if (accountId === null) return Object.keys(mapping).length ? null : undefined;
  if (accountId === undefined || !Object.hasOwn(mapping, accountId)) return;
  const userId = mapping[accountId]!;
  if ((await kaneoAssignableMembers(tx, target, [userId])).has(userId))
    return userId;
}
