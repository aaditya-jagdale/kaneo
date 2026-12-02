import { recordAdminAction } from "../admin/audit/record-admin-action";
import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { reserveIssueProvider } from "../integrations/issue-provider-ownership";
import { readJiraBoardDestinations } from "./board-destinations";
import { reconnectJiraPairing } from "./reconnect-pairing";
import { jiraPairingDetails } from "./pairing-details";

const project = schema.projectTable;
const connection = schema.jiraConnectionTable;
const pairing = schema.jiraProjectSyncTable;
export async function createJiraPairing(input: {
  projectId: string;
  connectionId: string;
  jiraBoardId: string;
  jiraProjectId: string;
  issueTypeId: string;
  actorId?: string;
}) {
  const [target] = await db
    .select({
      workspaceId: project.workspaceId,
      cloudId: connection.cloudId,
    })
    .from(project)
    .innerJoin(connection, eq(connection.workspaceId, project.workspaceId))
    .where(
      and(
        eq(project.id, input.projectId),
        eq(connection.id, input.connectionId),
        isNull(project.archivedAt),
      ),
    );
  if (!target)
    throw new HTTPException(404, {
      message: "Jira connection or project not found",
    });

  const { actorId, ...selection } = input;
  const { issueTypes } = await readJiraBoardDestinations({
    ...selection,
    workspaceId: target.workspaceId,
  });
  if (!issueTypes.some(({ id }) => id === input.issueTypeId)) {
    throw new HTTPException(400, {
      message: "Select a creatable Jira issue type",
    });
  }

  try {
    return await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: connection.id })
        .from(connection)
        .where(
          and(
            eq(connection.id, input.connectionId),
            eq(connection.state, "active"),
          ),
        )
        .for("update");
      if (!current)
        throw new HTTPException(409, { message: "Jira authorization changed" });
      await reserveIssueProvider(tx, input.projectId, "jira");
      // Serialize history checks even when different Kaneo projects use the same Jira board.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["jira-board-reservation", target.cloudId, input.jiraBoardId])}, 0))`,
      );
      const reconnected = await reconnectJiraPairing(tx, {
        ...selection,
        ...target,
      });
      if (reconnected) {
        await recordAdminAction(
          {
            actorUserId: actorId ?? null,
            action: "jira.pairing_reconnected",
            targetType: "project",
            targetId: input.projectId,
            metadata: {
              workspaceId: target.workspaceId,
              pairingId: reconnected.id,
            },
          },
          tx,
        );
        return reconnected;
      }
      const [created] = await tx
        .insert(pairing)
        .values({
          ...selection,
          ...target,
          reservedAt: sql`(clock_timestamp() AT TIME ZONE 'utc')`,
          fieldMapping: {},
          statusMapping: {},
        })
        .returning(jiraPairingDetails);
      return created!;
    });
  } catch (error) {
    const cause = (error as { cause?: { code?: string; constraint?: string } })
      ?.cause;
    if (
      cause?.code === "23505" &&
      (cause.constraint === "jira_project_sync_kaneo_board" ||
        cause.constraint === "jira_project_sync_jira_board")
    )
      throw new HTTPException(409, {
        message: "One of these boards is already paired",
      });
    throw error;
  }
}
