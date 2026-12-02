import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  pagingNumber,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  jiraDestinationsSchema,
  readJiraBoardDestinations,
} from "./board-destinations";
import { connectJiraWorkspace, listJiraConnections } from "./connect-workspace";
import { jiraBoardSchema, listJiraBoards } from "./list-boards";
import { jiraAuthorizationUrl, jiraOAuthCallbackUrl } from "./oauth-client";
import { createJiraOAuthState } from "./oauth-state";

const workspaceId = z.object({ workspaceId: z.string().min(1).max(64) });
const siteUrl = z
  .string()
  .regex(/^https:\/\/[a-z0-9-]+\.atlassian\.net\/?$/i)
  .transform((value) => new URL(value).origin)
  .openapi({ type: "string" });
const connection = z.object({
  id: z.string(),
  cloudId: z.string(),
  siteUrl: z.string(),
  state: z.enum(["active", "reauth_required", "paused"]),
});
const settingsAccess = [
  workspaceAccess.fromParam("workspaceId"),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
];
const base = { tags: ["Jira"], middleware: settingsAccess };
const errors = {
  400: errorResponse("Invalid Jira connection request"),
  403: errorResponse("Workspace or Jira access denied"),
  409: errorResponse("Jira authorization or connection conflict"),
  502: errorResponse("Atlassian could not complete the request"),
  503: errorResponse("Jira OAuth is unavailable"),
};
const start = createRoute({
  operationId: "startJiraWorkspaceOAuth",
  ...base,
  method: "post",
  path: "/{workspaceId}/oauth/start",
  summary: "Start Jira workspace authorization",
  request: {
    params: workspaceId,
    body: {
      required: true,
      content: { "application/json": { schema: z.object({ siteUrl }) } },
    },
  },
  responses: {
    200: jsonResponse(
      "Atlassian authorization URL",
      z.object({ authorizationUrl: z.string() }),
    ),
    ...errors,
  },
});
const complete = createRoute({
  operationId: "completeJiraWorkspaceOAuth",
  ...base,
  method: "post",
  path: "/{workspaceId}/oauth/complete",
  summary: "Complete Jira workspace authorization",
  request: {
    params: workspaceId,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            siteUrl,
            state: z.string().length(43),
            code: z.string().min(1).max(4096),
          }),
        },
      },
    },
  },
  responses: { 200: jsonResponse("Authorized site", connection), ...errors },
});
const list = createRoute({
  operationId: "listJiraWorkspaceConnections",
  ...base,
  method: "get",
  path: "/{workspaceId}/connections",
  summary: "List Jira workspace connections",
  request: { params: workspaceId },
  responses: {
    200: jsonResponse("Workspace Jira connections", z.array(connection)),
    403: errors[403],
  },
});

const boards = createRoute({
  operationId: "listJiraBoards",
  ...base,
  method: "get",
  path: "/{workspaceId}/connections/{connectionId}/boards",
  summary: "List boards available to the connected Jira account",
  request: {
    params: workspaceId.extend({ connectionId: z.string().min(1).max(64) }),
    query: z.object({ startAt: pagingNumber(0, 1_000_000, 0) }),
  },
  responses: {
    200: jsonResponse(
      "Jira board page",
      z.object({
        boards: z.array(jiraBoardSchema),
        nextStartAt: z.number().int().nullable(),
      }),
    ),
    404: errorResponse("Jira connection not found"),
    ...errors,
  },
});

const destinations = createRoute({
  operationId: "listJiraBoardDestinations",
  ...base,
  method: "get",
  path: "/{workspaceId}/connections/{connectionId}/boards/{jiraBoardId}/destinations",
  summary: "List Jira destination projects and creatable issue types",
  request: {
    params: workspaceId.extend({
      connectionId: z.string().min(1).max(64),
      jiraBoardId: z.string().regex(/^[1-9]\d{0,19}$/),
    }),
    query: z.object({
      jiraProjectId: z
        .string()
        .regex(/^[1-9]\d{0,19}$/)
        .optional(),
    }),
  },
  responses: {
    200: jsonResponse("Jira board destinations", jiraDestinationsSchema),
    404: errorResponse("Jira connection not found"),
    ...errors,
  },
});

export const jiraConnectionRoutes = apiRouter()
  .openapi(start, async (c) => {
    const callback = jiraOAuthCallbackUrl();
    const state = await createJiraOAuthState({
      ...c.req.valid("param"),
      ...c.req.valid("json"),
      userId: c.get("userId"),
      callbackUrl: callback,
    });
    c.header("Cache-Control", "no-store");
    return c.json(
      { authorizationUrl: jiraAuthorizationUrl(callback, state) },
      200,
    );
  })
  .openapi(complete, async (c) => {
    const result = await connectJiraWorkspace({
      ...c.req.valid("param"),
      ...c.req.valid("json"),
      userId: c.get("userId"),
      callbackUrl: jiraOAuthCallbackUrl(),
    });
    c.header("Cache-Control", "no-store");
    return c.json(result, 200);
  })
  .openapi(list, async (c) =>
    c.json(await listJiraConnections(c.req.valid("param").workspaceId), 200),
  )
  .openapi(boards, async (c) => {
    const { workspaceId, connectionId } = c.req.valid("param");
    return c.json(
      await listJiraBoards(
        workspaceId,
        connectionId,
        c.req.valid("query").startAt,
      ),
      200,
    );
  })
  .openapi(destinations, async (c) =>
    c.json(
      await readJiraBoardDestinations({
        ...c.req.valid("param"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  );
