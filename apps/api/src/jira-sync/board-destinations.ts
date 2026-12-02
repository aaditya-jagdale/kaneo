import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { getJiraAccessToken } from "./access-token";

const externalId = z.string().regex(/^[1-9]\d{0,19}$/);
export const jiraDestinationSchema = z.object({
  id: externalId,
  name: z.string().min(1),
});
export const jiraDestinationsSchema = z.object({
  projects: z.array(jiraDestinationSchema),
  issueTypes: z.array(jiraDestinationSchema),
});
const projectList = z.array(jiraDestinationSchema);
export const jiraBoardProjectsSchema = z.union([
  projectList,
  z
    .object({ values: projectList, isLast: z.literal(true) })
    .transform((page) => page.values),
]);

export async function readJiraBoardDestinations(input: {
  workspaceId: string;
  connectionId: string;
  jiraBoardId: string;
  jiraProjectId?: string;
}) {
  const { workspaceId, connectionId, jiraBoardId, jiraProjectId } = input;
  const connections = schema.jiraConnectionTable;
  const [connection] = await db
    .select({ cloudId: connections.cloudId })
    .from(connections)
    .where(
      and(
        eq(connections.workspaceId, workspaceId),
        eq(connections.id, connectionId),
      ),
    );
  if (!connection)
    throw new HTTPException(404, { message: "Jira connection not found" });

  const token = await getJiraAccessToken(connectionId, workspaceId);
  const base =
    "https://api.atlassian.com/ex/jira/" +
    encodeURIComponent(connection.cloudId);

  async function read<T>(path: string, validation: z.ZodType<T>) {
    try {
      const response = await withoutOutboundTelemetry(() =>
        fetch(base + path, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        }),
      );
      if (response.status === 403 || response.status === 404) {
        throw new HTTPException(403, {
          message: "Jira pairing target is not accessible",
        });
      }
      if (!response.ok) throw new Error();
      return validation.parse(await response.json());
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      throw new HTTPException(502, {
        message: "Jira pairing target could not be verified",
      });
    }
  }

  const boardPath = "/rest/agile/1.0/board/" + encodeURIComponent(jiraBoardId);
  const [board, projects] = await Promise.all([
    read(boardPath, z.object({ id: z.number().int() })),
    read(boardPath + "/project/full", jiraBoardProjectsSchema),
  ]);
  if (String(board.id) !== jiraBoardId) {
    throw new HTTPException(403, {
      message: "Jira pairing target is not accessible",
    });
  }
  if (!jiraProjectId) return { projects, issueTypes: [] };
  if (!projects.some(({ id }) => id === jiraProjectId)) {
    throw new HTTPException(400, {
      message: "Select a project covered by the Jira board",
    });
  }

  const path =
    "/rest/api/3/issue/createmeta/" +
    encodeURIComponent(jiraProjectId) +
    "/issuetypes";
  const result = await read(
    path,
    z.object({
      issueTypes: z.array(
        jiraDestinationSchema.extend({ subtask: z.boolean() }),
      ),
    }),
  );
  const issueTypes = result.issueTypes
    .filter(({ subtask }) => !subtask)
    .map(({ id, name }) => ({ id, name }));
  return { projects, issueTypes };
}
