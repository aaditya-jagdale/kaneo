import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { getJiraAccessToken } from "./access-token";

export const jiraBoardSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  type: z.string(),
});
const boardResponse = z.object({
  values: z.array(jiraBoardSchema),
  startAt: z.number().int().nonnegative(),
  isLast: z.boolean(),
});

export async function listJiraBoards(
  workspaceId: string,
  connectionId: string,
  startAt: number,
) {
  const connections = schema.jiraConnectionTable;
  const [connection] = await db
    .select({ cloudId: connections.cloudId })
    .from(connections)
    .where(
      and(
        eq(connections.id, connectionId),
        eq(connections.workspaceId, workspaceId),
      ),
    );
  if (!connection)
    throw new HTTPException(404, { message: "Jira connection not found" });

  const token = await getJiraAccessToken(connectionId, workspaceId);
  const url = new URL(
    "/ex/jira/" +
      encodeURIComponent(connection.cloudId) +
      "/rest/agile/1.0/board",
    "https://api.atlassian.com",
  );
  url.search = new URLSearchParams({
    startAt: String(startAt),
    maxResults: "50",
  }).toString();
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (response.status === 403) {
      throw new HTTPException(403, {
        message: "The connected Atlassian account cannot list Jira boards",
      });
    }
    if (!response.ok) throw new Error();
    const page = boardResponse.parse(await response.json());
    if (!page.isLast && (page.values.length === 0 || page.startAt < startAt))
      throw new Error();
    return {
      boards: page.values,
      nextStartAt: page.isLast ? null : page.startAt + page.values.length,
    };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(502, { message: "Jira boards could not be read" });
  }
}
