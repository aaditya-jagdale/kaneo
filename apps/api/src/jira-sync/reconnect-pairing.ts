import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import {
  jiraJobTable as job,
  jiraProjectSyncTable as pairing,
} from "../database/schema";
import { jiraPairingDetails } from "./pairing-details";

const lastConnection = alias(pairing, "last_jira_pairing");
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function reconnectJiraPairing(
  tx: Transaction,
  input: {
    projectId: string;
    workspaceId: string;
    connectionId: string;
    cloudId: string;
    jiraBoardId: string;
    jiraProjectId: string;
    issueTypeId: string;
  },
) {
  const sameProject = eq(pairing.projectId, input.projectId);
  const sameBoard = and(
    eq(pairing.cloudId, input.cloudId),
    eq(pairing.jiraBoardId, input.jiraBoardId),
  );
  const history = await tx
    .select({
      id: pairing.id,
      jiraProjectId: pairing.jiraProjectId,
      disconnectedAt: pairing.disconnectedAt,
    })
    .from(pairing)
    .where(
      and(
        sameProject,
        sameBoard,
        eq(pairing.workspaceId, input.workspaceId),
        eq(pairing.state, "disconnected"),
      ),
    )
    .orderBy(
      sql`${pairing.disconnectedAt} desc nulls last`,
      sql`${pairing.id} desc`,
    )
    .limit(2)
    .for("no key update");
  const [previous, older] = history;
  if (!previous) return;

  const conflict = () =>
    new HTTPException(409, {
      message: "The Jira pairing history could not be reused",
    });
  if (
    older &&
    (!previous.disconnectedAt ||
      !older.disconnectedAt ||
      previous.disconnectedAt.getTime() === older.disconnectedAt.getTime())
  )
    throw conflict();

  const [intervening] = await tx
    .select({ id: pairing.id })
    .from(pairing)
    .innerJoin(lastConnection, eq(lastConnection.id, previous.id))
    .where(
      and(
        ne(pairing.id, previous.id),
        or(sameProject, sameBoard),
        or(
          ne(pairing.projectId, input.projectId),
          ne(pairing.cloudId, input.cloudId),
          ne(pairing.jiraBoardId, input.jiraBoardId),
        ),
        or(
          ne(pairing.state, "disconnected"),
          isNull(lastConnection.disconnectedAt),
          sql`coalesce(${pairing.reservedAt}, ${pairing.disconnectedAt}) >= ${lastConnection.disconnectedAt}`,
          and(isNull(pairing.reservedAt), isNull(pairing.disconnectedAt)),
        ),
      ),
    )
    .limit(1);
  if (intervening) throw conflict();

  if (previous.jiraProjectId !== input.jiraProjectId) {
    // Old signed write evidence must stay tied to the destination of the original request.
    await tx
      .update(job)
      .set({
        payload: sql`${job.payload} || jsonb_build_object('jiraProjectId', ${previous.jiraProjectId}::text)`,
      })
      .where(
        and(
          eq(job.projectSyncId, previous.id),
          isNull(sql`${job.payload}->>'jiraProjectId'`),
          or(
            and(
              eq(job.type, "create_issue"),
              sql`${job.payload}->>'attemptId' is not null`,
            ),
            and(
              eq(job.type, "bootstrap_export"),
              sql`${job.payload}->'attempts' is not null`,
            ),
          ),
        ),
      );
  }

  const [reconnected] = await tx
    .update(pairing)
    .set({
      connectionId: input.connectionId,
      jiraProjectId: input.jiraProjectId,
      issueTypeId: input.issueTypeId,
      reservedAt: sql`(clock_timestamp() AT TIME ZONE 'utc')`,
      disconnectedAt: null,
      state: "paused",
      visibilityGate: "quarantined",
    })
    .where(and(eq(pairing.id, previous.id), eq(pairing.state, "disconnected")))
    .returning(jiraPairingDetails);
  if (!reconnected) throw conflict();
  return reconnected;
}
