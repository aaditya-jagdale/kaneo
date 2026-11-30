import { and, eq, inArray, sql } from "drizzle-orm";
import { schema } from "../../database";
import { chunk } from "../../import/writer/chunk";
import { clearMemberProjectAccess } from "../../project-access/clear-member-project-access";
import type { DbOrTx } from "../../project-access/db-or-tx";
import type { ResolvedProjectAccess } from "../../project-access/resolve-project-access-request";

export async function writeDirectoryMembers(
  database: DbOrTx,
  workspaceId: string,
  users: { email: string; name: string }[],
  existingMemberIds: ReadonlySet<string>,
  access: ResolvedProjectAccess,
) {
  let added = 0;
  let skipped = 0;

  for (const batch of chunk(users)) {
    const existing = await database
      .select({
        id: schema.userTable.id,
        email: sql<string>`lower(${schema.userTable.email})`,
        emailVerified: schema.userTable.emailVerified,
      })
      .from(schema.userTable)
      .where(
        inArray(
          sql`lower(${schema.userTable.email})`,
          batch.map(({ email }) => email),
        ),
      )
      .orderBy(schema.userTable.id)
      .for("update");

    const byEmail = new Map<string, (typeof existing)[number][]>();
    for (const row of existing) {
      const matches = byEmail.get(row.email);
      if (matches) matches.push(row);
      else byEmail.set(row.email, [row]);
    }
    const addedUsers: { id: string; email: string }[] = [];
    const newUsers = batch.filter(({ email }) => !byEmail.has(email));

    for (const matches of byEmail.values()) {
      if (matches.some(({ id }) => existingMemberIds.has(id))) continue;
      const [user] = matches;
      // An unverified local account could have been registered by someone else.
      if (matches.length === 1 && user?.emailVerified) addedUsers.push(user);
      else skipped++;
    }

    if (newUsers.length > 0) {
      const created = await database
        .insert(schema.userTable)
        .values(
          newUsers.map((user) => ({
            ...user,
            role: "user",
            emailVerified: true,
          })),
        )
        .onConflictDoNothing({ target: schema.userTable.email })
        .returning({ id: schema.userTable.id, email: schema.userTable.email });
      addedUsers.push(...created);
      skipped += newUsers.length - created.length;
    }
    if (addedUsers.length === 0) continue;

    // An old invitation must not replace the access granted by this import.
    await database
      .update(schema.invitationTable)
      .set({ status: "canceled" })
      .where(
        and(
          eq(schema.invitationTable.workspaceId, workspaceId),
          eq(schema.invitationTable.status, "pending"),
          inArray(
            sql`lower(${schema.invitationTable.email})`,
            addedUsers.map(({ email }) => email),
          ),
        ),
      );

    const userIds = addedUsers.map(({ id }) => id);

    await clearMemberProjectAccess(workspaceId, userIds, database);
    if (access.projectAccess === "selected") {
      await database.insert(schema.workspaceMemberAccessTable).values(
        userIds.map((userId) => ({
          workspaceId,
          userId,
          projectAccess: "selected",
        })),
      );
      for (const projectIds of chunk(access.projectIds, 25)) {
        await database.insert(schema.workspaceMemberProjectTable).values(
          userIds.flatMap((userId) =>
            projectIds.map((projectId) => ({
              workspaceId,
              userId,
              projectId,
            })),
          ),
        );
      }
    }

    const joinedAt = new Date();
    await database.insert(schema.workspaceUserTable).values(
      userIds.map((userId) => ({
        workspaceId,
        userId,
        role: "member",
        joinedAt,
      })),
    );
    added += userIds.length;
  }
  return { added, skipped };
}
