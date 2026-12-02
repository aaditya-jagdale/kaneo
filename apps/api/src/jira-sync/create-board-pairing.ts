import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import db, { schema } from "../database";
import { ApiError } from "../errors/api-error";
import { assertIssueProviderAvailable } from "../integrations/issue-provider-ownership";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { getJiraAccessToken } from "./access-token";
import { createJiraPairing } from "./create-pairing";
import { getJiraPairing } from "./pairing-details";
import { withJiraRefreshLock } from "./refresh-lock";

export const jiraBoardProjectKey = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{0,49}$/);
const numericId = z.string().regex(/^[1-9]\d{0,19}$/);
const board = z.object({ id: z.number().int().positive() });
const filter = z.object({
  id: numericId,
  name: z.string(),
  jql: z.string().optional(),
});

export async function createJiraBoardPairing(input: {
  projectId: string;
  connectionId: string;
  projectKey: string;
  actorId: string;
}) {
  const { projectId, connectionId, actorId } = input;
  const projectKey = jiraBoardProjectKey.parse(input.projectKey);
  const project = schema.projectTable;
  const connection = schema.jiraConnectionTable;
  const [target] = await db
    .select({
      workspaceId: project.workspaceId,
      name: project.name,
      cloudId: connection.cloudId,
    })
    .from(project)
    .innerJoin(connection, eq(connection.workspaceId, project.workspaceId))
    .where(
      and(
        eq(project.id, projectId),
        eq(connection.id, connectionId),
        isNull(project.archivedAt),
      ),
    );
  if (!target)
    throw new HTTPException(404, {
      message: "Jira connection or project not found",
    });
  const token = await getJiraAccessToken(connectionId, target.workspaceId);
  return withJiraRefreshLock("board:" + projectId, async () => {
    await assertIssueProviderAvailable(db, projectId, "jira");
    if (await getJiraPairing(projectId))
      throw new HTTPException(409, {
        message: "This Kaneo project already has a Jira pairing",
      });

    const base =
      "https://api.atlassian.com/ex/jira/" + encodeURIComponent(target.cloudId);
    async function request<T>(
      stage: "PROJECT" | "ISSUE_TYPES" | "FILTER" | "BOARD",
      path: string,
      bodySchema: z.ZodType<T>,
      body?: object,
    ) {
      try {
        const response = await withoutOutboundTelemetry(() =>
          fetch(base + path, {
            method: body ? "POST" : "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
              ...(body && { "Content-Type": "application/json" }),
            },
            body: body && JSON.stringify(body),
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          }),
        );
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          if ([401, 403, 404].includes(response.status))
            throw new ApiError(403, {
              code: `JIRA_BOARD_${stage}_DENIED`,
              message: `Jira rejected the ${stage.toLowerCase().replace("_", " ")} request (HTTP ${response.status}).`,
            });
          throw new Error("Jira board setup failed");
        }
        return bodySchema.parse(await readBoundedJson(response, 524_288));
      } catch (error) {
        if (error instanceof HTTPException) throw error;
        throw new HTTPException(502, {
          message:
            "Jira could not complete board setup. Retry to recover any board or filter already created.",
        });
      }
    }

    const jiraProject = await request(
      "PROJECT",
      "/rest/api/3/project/" + projectKey,
      z.object({ id: numericId }),
    );
    const metadata = await request(
      "ISSUE_TYPES",
      "/rest/api/3/issue/createmeta/" + jiraProject.id + "/issuetypes",
      z.object({
        issueTypes: z.array(
          z.object({
            id: numericId,
            name: z.string(),
            subtask: z.boolean(),
            hierarchyLevel: z.number().optional(),
          }),
        ),
      }),
    );
    const types = metadata.issueTypes.filter(
      ({ subtask, hierarchyLevel }) => !subtask && (hierarchyLevel ?? 0) === 0,
    );
    const issueType =
      types.find(({ name }) => name.toLowerCase() === "task") ?? types[0];
    if (!issueType)
      throw new HTTPException(400, {
        message: "The Jira project has no creatable standard issue type",
      });

    const filterName = `Kaneo ${projectId} (${projectKey})`;
    const jql = `project = ${jiraProject.id} ORDER BY Rank ASC`;
    const filters = await request(
      "FILTER",
      "/rest/api/3/filter/my",
      z.array(filter),
    );
    const matching = filters.filter(
      (item) => item.name === filterName && item.jql === jql,
    );
    if (matching.length > 1)
      throw new HTTPException(409, {
        message: "Multiple Jira filters exist for this Kaneo project",
      });
    const savedFilter =
      matching[0] ??
      (await request(
        "FILTER",
        "/rest/api/3/filter?overrideSharePermissions=true",
        filter,
        { name: filterName, jql, sharePermissions: [] },
      ));
    const existingBoards = matching.length
      ? await request(
          "BOARD",
          "/rest/agile/1.0/board/filter/" + savedFilter.id,
          z.union([
            z
              .object({ values: z.array(board), isLast: z.literal(true) })
              .transform(({ values }) => values),
            board.transform((value) => [value]),
          ]),
        )
      : [];
    if (existingBoards.length > 1)
      throw new HTTPException(409, {
        message: "Multiple Jira boards use the Kaneo filter",
      });
    const created =
      existingBoards[0] ??
      (await request("BOARD", "/rest/agile/1.0/board", board, {
        name: `${target.name.slice(0, 210)} · Kaneo (${projectKey})`.slice(
          0,
          254,
        ),
        type: "kanban",
        filterId: numericIdNumber(savedFilter.id),
        location: { type: "project", projectKeyOrId: jiraProject.id },
      }));
    return createJiraPairing({
      projectId,
      connectionId,
      actorId,
      jiraBoardId: String(created.id),
      jiraProjectId: jiraProject.id,
      issueTypeId: issueType.id,
    });
  });
}

function numericIdNumber(id: string) {
  const value = Number(id);
  if (!Number.isSafeInteger(value))
    throw new HTTPException(502, {
      message: "Jira returned an unsupported filter ID",
    });
  return value;
}
