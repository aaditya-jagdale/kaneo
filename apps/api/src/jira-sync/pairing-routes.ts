import { requestJiraTaskAccess } from "./request-task-access";
import { decideJiraReview } from "./decide-review-job";
import { listJiraReviews } from "./list-review-jobs";
import { requestJiraCandidateReview } from "./request-candidate-review";
import {
  jiraReviewCandidateId,
  jiraReviewEntry,
  jiraReviewId,
} from "./review-contract";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { approveJiraBootstrap } from "./approve-bootstrap";
import {
  createJiraBoardPairing,
  jiraBoardProjectKey,
} from "./create-board-pairing";
import { createJiraPairing } from "./create-pairing";
import { disconnectJiraPairing } from "./disconnect-pairing";
import { pauseJiraPairing } from "./pause-pairing";
import { getJiraPairing } from "./pairing-details";
import { previewJiraBootstrap } from "./preview-bootstrap";
import { jiraIssuePreviewSchema } from "./read-board-issue-page";
import { jiraScopeHash } from "./read-board-scope";
import { requestJiraBoardRepair } from "./request-board-repair";
import { jiraStatusMapping } from "./status-mapping";
import { jiraAssigneeMapping } from "./assignee-mapping";
import { jiraPriorityMapping, kaneoPriorities } from "./priority-mapping";
import { jiraDestinationSchema } from "./board-destinations";

const externalId = z.string().regex(/^[1-9]\d{0,19}$/);
const identifier = z.string().min(1).max(64);
const params = z.object({ projectId: identifier });
const detail = z.object({
  id: z.string(),
  connectionId: identifier,
  bootstrapApproved: z.boolean(),
  jiraBoardId: externalId,
  jiraProjectId: externalId,
  issueTypeId: externalId,
  state: z.enum(["bootstrapping", "active", "paused", "disconnected"]),
  visibilityGate: z.enum(["open", "quarantined"]),
});
const access = [
  workspaceAccess.fromProject("projectId"),
  requireWorkspacePermission({
    workspace: ["manage_settings"],
    project: ["update"],
  }),
];
const base = { tags: ["Jira"], middleware: access };
const route = createRoute({
  operationId: "createJiraBoardPairing",
  ...base,
  method: "post",
  path: "/{projectId}/pairing",
  summary:
    "Reserve a Jira board pairing, optionally creating a board from a Jira project key",
  request: {
    params: z.object({ projectId: z.string().min(1).max(64) }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.union([
            z.object({
              connectionId: identifier,
              projectKey: jiraBoardProjectKey,
            }),
            z.object({
              connectionId: identifier,
              jiraBoardId: externalId,
              jiraProjectId: externalId,
              issueTypeId: externalId,
            }),
          ]),
        },
      },
    },
  },
  responses: {
    201: jsonResponse("Pending Jira board pairing", detail),
    400: errorResponse("Invalid Jira board or issue type"),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Project or Jira connection not found"),
    409: errorResponse("Pairing or authorization conflict"),
    502: errorResponse("Jira pairing target could not be verified"),
    503: errorResponse("Jira credentials or service unavailable"),
  },
});

const read = createRoute({
  operationId: "getJiraBoardPairing",
  ...base,
  method: "get",
  path: "/{projectId}/pairing",
  summary: "Get the current Jira board pairing",
  request: { params },
  responses: {
    200: jsonResponse(
      "Current Jira board pairing",
      detail
        .extend({
          webhookExpiresAt: nullableResponseTimestamp,
          webhookCleanupPending: z.boolean(),
          lastWebhookAt: nullableResponseTimestamp,
          lastRepairAt: nullableResponseTimestamp,
          bootstrapPhase: z
            .enum([
              "registering",
              "waiting_for_delivery",
              "importing",
              "exporting",
              "finishing",
            ])
            .nullable(),
          queuedJobs: z.number().int().nonnegative(),
          oldestPendingAt: nullableResponseTimestamp,
          linkedIssues: z.number().int().nonnegative(),
          expiredIssues: z.number().int().nonnegative(),
          expiredComments: z.number().int().nonnegative(),
          repairState: z
            .enum(["pending", "running", "done", "failed", "needs_review"])
            .nullable(),
          webhookDegraded: z.boolean(),
        })
        .nullable(),
    ),
    403: errorResponse("Pairing access denied"),
  },
});

const disconnect = createRoute({
  operationId: "disconnectJiraBoardPairing",
  ...base,
  method: "delete",
  path: "/{projectId}/pairing/{pairingId}",
  summary: "Disconnect a Jira board pairing",
  request: { params: params.extend({ pairingId: identifier }) },
  responses: {
    200: jsonResponse(
      "Pairing disconnected",
      z.object({ webhookCleanupPending: z.boolean() }),
    ),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Pairing not found"),
  },
});

const pause = createRoute({
  operationId: "pauseJiraBoardPairing",
  ...base,
  method: "post",
  path: "/{projectId}/pairing/{pairingId}/pause",
  summary: "Pause Jira sync and retire the webhook registration",
  request: { params: params.extend({ pairingId: identifier }) },
  responses: {
    200: jsonResponse(
      "Jira pairing paused",
      z.object({ webhookCleanupPending: z.boolean() }),
    ),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Pairing not found"),
  },
});

const approve = createRoute({
  operationId: "approveJiraBoardPairing",
  ...base,
  method: "post",
  path: "/{projectId}/pairing/{pairingId}/approve",
  summary: "Approve both data-sharing audiences and start or resume Jira sync",
  request: {
    params: params.extend({ pairingId: identifier }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            jiraAudienceApproved: z.literal(true),
            kaneoAudienceApproved: z.literal(true),
            scopeHash: jiraScopeHash,
            statusMapping: jiraStatusMapping.optional(),
            assigneeMapping: jiraAssigneeMapping.optional(),
            priorityMapping: jiraPriorityMapping.optional(),
          }),
        },
      },
    },
  },
  responses: {
    202: jsonResponse(
      "Jira bootstrap queued",
      z.object({ queued: z.literal(true) }),
    ),
    400: errorResponse("Both audiences require approval"),
    403: errorResponse("Pairing access denied"),
    409: errorResponse("Jira pairing is not ready for approval"),
    502: errorResponse("Jira board scope could not be verified"),
  },
});

const preview = createRoute({
  operationId: "previewJiraBoardBootstrap",
  tags: ["Jira"],
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({
      workspace: ["manage_settings"],
      project: ["update"],
      task: ["read"],
    }),
  ] as const,
  method: "get",
  path: "/{projectId}/pairing/{pairingId}/preview",
  summary: "Preview eligible Jira issues and unlinked Kaneo tasks",
  request: {
    params: params.extend({ pairingId: identifier }),
    query: z.object({
      nextPageToken: z.string().min(1).max(4096).optional(),
      afterTaskId: identifier.optional(),
    }),
  },
  responses: {
    200: jsonResponse(
      "Jira bootstrap preview page",
      z.object({
        issues: z.array(jiraIssuePreviewSchema),
        nextPageToken: z.string().nullable(),
        scopeHash: jiraScopeHash,
        savedStatusMapping: jiraStatusMapping.optional(),
        savedPriorityMapping: jiraPriorityMapping.optional(),
        savedAssigneeMapping: jiraAssigneeMapping.optional(),
        jiraStatuses: z.array(
          z.object({ id: externalId, columnName: z.string().nullable() }),
        ),
        kaneoColumns: z.array(z.object({ id: identifier, name: z.string() })),
        jiraPriorities: z.array(jiraDestinationSchema),
        kaneoPriorities: z.array(kaneoPriorities),
        tasks: z.array(z.object({ id: identifier, title: z.string() })),
        nextTaskId: identifier.nullable(),
      }),
    ),
    403: errorResponse("Preview access denied"),
    404: errorResponse("Pending Jira pairing not found"),
    409: errorResponse("Jira pairing or authorization changed"),
    502: errorResponse("Jira board could not be read"),
    503: errorResponse("Jira credentials or service unavailable"),
  },
});

const repair = createRoute({
  operationId: "repairJiraBoardPairing",
  ...base,
  method: "post",
  path: "/{projectId}/pairing/{pairingId}/repair",
  summary: "Queue an explicit Jira board repair",
  request: { params: params.extend({ pairingId: identifier }) },
  responses: {
    202: jsonResponse("Jira repair queued", z.object({ repairId: identifier })),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Project not found"),
    409: errorResponse("Jira pairing is not active"),
  },
});

const reviewList = createRoute({
  operationId: "listJiraSyncReviews",
  ...base,
  method: "get",
  path: "/{projectId}/pairing/{pairingId}/reviews",
  summary: "List Jira sync jobs requiring review",
  request: {
    params: params.extend({ pairingId: identifier }),
    query: z.object({ after: jiraReviewId.optional() }),
  },
  responses: {
    200: jsonResponse(
      "Jira jobs requiring review",
      z.object({
        reviews: z.array(jiraReviewEntry),
        next: jiraReviewId.nullable(),
      }),
    ),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Project not found"),
  },
});

const candidateReview = createRoute({
  operationId: "verifyJiraSyncReviewCandidate",
  ...base,
  method: "post",
  path: "/{projectId}/pairing/{pairingId}/reviews/{jobId}/candidate",
  summary:
    "Verify a Jira issue or comment against an unresolved create attempt",
  request: {
    params: params.extend({ pairingId: identifier, jobId: jiraReviewId }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ candidateId: jiraReviewCandidateId }),
        },
      },
    },
  },
  responses: {
    202: jsonResponse(
      "Jira candidate verification queued",
      z.object({ queued: z.literal(true) }),
    ),
    400: errorResponse("Invalid Jira candidate ID"),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Project not found"),
    409: errorResponse("Jira create attempt is unavailable for review"),
  },
});

const reviewDecision = createRoute({
  operationId: "decideJiraSyncReview",
  ...base,
  method: "post",
  path: "/{projectId}/pairing/{pairingId}/reviews/{jobId}/decision",
  summary: "Discard a Jira sync job or authorize a single retry for a create",
  request: {
    params: params.extend({ pairingId: identifier, jobId: jiraReviewId }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.discriminatedUnion("action", [
            z.object({
              action: z.literal("retry"),
              acknowledgeDuplicateRisk: z.literal(true),
              taskId: identifier.optional(),
            }),
            z.object({
              action: z.literal("discard"),
              taskId: identifier.optional(),
            }),
          ]),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      "Jira review decision recorded",
      z.object({ recorded: z.literal(true) }),
    ),
    400: errorResponse("Invalid Jira review decision"),
    403: errorResponse("Pairing access denied"),
    404: errorResponse("Project not found"),
    409: errorResponse("Jira review decision no longer available"),
  },
});

const taskAccess = createRoute({
  operationId: "revalidateJiraTaskAccess",
  method: "post",
  path: "/{projectId}/tasks/{taskId}/access",
  tags: ["Jira"],
  summary: "Revalidate Jira access for one linked task",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: params.extend({ taskId: identifier }) },
  responses: {
    200: jsonResponse(
      "Jira task access status",
      z.object({
        status: z.enum(["visible", "pending", "unavailable"]),
      }),
    ),
    403: errorResponse("Task read permission required"),
    404: errorResponse("Task or Jira pairing not available"),
  },
});

export const jiraPairingRoutes = apiRouter()
  .openapi(taskAccess, async (c) =>
    c.json(
      await requestJiraTaskAccess({
        ...c.req.valid("param"),
        actorId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(route, async (c) => {
    const data = c.req.valid("json");
    const context = { ...c.req.valid("param"), actorId: c.get("userId") };
    const result =
      "projectKey" in data
        ? await createJiraBoardPairing({ ...context, ...data })
        : await createJiraPairing({ ...context, ...data });
    return c.json(result, 201);
  })
  .openapi(read, async (c) =>
    c.json(await getJiraPairing(c.req.valid("param").projectId), 200),
  )
  .openapi(disconnect, async (c) => {
    const { projectId, pairingId } = c.req.valid("param");
    return c.json(
      await disconnectJiraPairing(projectId, pairingId, c.get("userId")),
      200,
    );
  })
  .openapi(pause, async (c) =>
    c.json(
      await pauseJiraPairing({
        ...c.req.valid("param"),
        actorId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(reviewList, async (c) =>
    c.json(
      await listJiraReviews({
        ...c.req.valid("param"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(reviewDecision, async (c) => {
    await decideJiraReview({
      ...c.req.valid("param"),
      ...c.req.valid("json"),
      actorId: c.get("userId"),
    });
    return c.json({ recorded: true as const }, 200);
  })
  .openapi(candidateReview, async (c) => {
    await requestJiraCandidateReview({
      ...c.req.valid("param"),
      ...c.req.valid("json"),
      actorId: c.get("userId"),
    });
    return c.json({ queued: true as const }, 202);
  })
  .openapi(repair, async (c) =>
    c.json(
      await requestJiraBoardRepair({
        ...c.req.valid("param"),
        actorId: c.get("userId"),
      }),
      202,
    ),
  )
  .openapi(approve, async (c) => {
    await approveJiraBootstrap({
      ...c.req.valid("param"),
      approvedBy: c.get("userId"),
      scopeHash: c.req.valid("json").scopeHash,
      statusMapping: c.req.valid("json").statusMapping,
      assigneeMapping: c.req.valid("json").assigneeMapping,
      priorityMapping: c.req.valid("json").priorityMapping,
    });
    return c.json({ queued: true as const }, 202);
  })
  .openapi(preview, async (c) =>
    c.json(
      await previewJiraBootstrap({
        ...c.req.valid("param"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  );
