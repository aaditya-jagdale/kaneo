import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { AdminAuditRequest } from "../../admin/audit/admin-audit-request";
import { recordAdminAction } from "../../admin/audit/record-admin-action";
import { lockWorkspace } from "../../admin/lock-workspace";
import { getUserAccess } from "../../admin/roles/get-instance-access";
import { syncWorkspaceSeats } from "../../billing/controllers/sync-seats";
import db, { schema } from "../../database";
import { publishEvent } from "../../events";
import {
  type ResolvedProjectAccess,
  resolveProjectAccessRequest,
} from "../../project-access/resolve-project-access-request";
import { roleHasWorkspacePermission } from "../../utils/require-workspace-permission";
import { workspaceArchivedError } from "../archive/workspace-archived-error";
import { readDirectoryUsers } from "../entra/read-directory-users";
import { writeDirectoryMembers } from "../entra/write-directory-members";

export async function importEntraMembers(
  request: ResolvedProjectAccess & { workspaceId: string; actorId: string },
  audit: AdminAuditRequest,
) {
  const { workspaceId, actorId } = request;
  const directory = await readDirectoryUsers();

  const result = await db.transaction(async (tx) => {
    const members = await lockWorkspace(tx, workspaceId);
    const [workspace] = await tx
      .select({ archivedAt: schema.workspaceTable.archivedAt })
      .from(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, workspaceId));
    if (workspace?.archivedAt) throw workspaceArchivedError();

    const actor = await getUserAccess(actorId, tx);
    const role = members.find(({ userId }) => userId === actorId)?.role;
    if (
      !actor.permissions.includes("users:create") ||
      (!actor.isAdmin &&
        (!role ||
          !(await roleHasWorkspacePermission(
            workspaceId,
            role,
            { invitation: ["create"] },
            tx,
          ))))
    ) {
      throw new HTTPException(403, {
        message: "Insufficient permissions to import members",
      });
    }

    const resolution = await resolveProjectAccessRequest({
      ...request,
      targetRole: "member",
      database: tx,
    });
    if (!resolution.ok) {
      throw new HTTPException(resolution.status, {
        message: resolution.message,
      });
    }

    const { added, skipped } = await writeDirectoryMembers(
      tx,
      workspaceId,
      directory.users,
      new Set(members.map(({ userId }) => userId)),
      resolution.access,
    );
    const result = { added, skipped: skipped + directory.skipped };
    if (added > 0) {
      await recordAdminAction(
        {
          ...audit,
          action: "workspace.members_imported",
          targetType: "workspace",
          targetId: workspaceId,
          metadata: { ...result, ...resolution.access, provider: "entra" },
        },
        tx,
      );
    }
    return result;
  });

  if (result.added > 0) {
    await publishEvent("project_members.updated", {
      workspaceId,
      projectIds:
        request.projectAccess === "selected" ? request.projectIds : undefined,
    }).catch(() =>
      console.error("Project member refresh after Entra import failed"),
    );
    void syncWorkspaceSeats(workspaceId).catch(() =>
      console.error("Seat sync after Entra import failed"),
    );
  }

  return result;
}
