import { HTTPException } from "hono/http-exception";
import { apiRouter, createRoute, errorResponse, z } from "../openapi";
import { boundedRequestBody } from "../utils/bounded-request-body";
import {
  commentWebhookEvents,
  issueWebhookEvents,
  receiveJiraWebhook,
} from "./receive-webhook";

const externalId = z.string().regex(/^\d{1,20}$/);
const issue = z.object({ id: externalId });
const matchedWebhookIds = z.array(z.number().int().positive()).min(1).max(100);
const event = z.discriminatedUnion("webhookEvent", [
  z.object({
    webhookEvent: z.enum(issueWebhookEvents),
    issue,
    matchedWebhookIds,
  }),
  z.object({
    webhookEvent: z.enum(commentWebhookEvents),
    issue,
    matchedWebhookIds,
    comment: z.object({ id: externalId }),
  }),
]);

const route = createRoute({
  operationId: "receiveJiraCloudWebhook",
  method: "post",
  path: "/{pairingId}/{binding}",
  tags: ["Integrations"],
  summary: "Receive a signed Jira Cloud webhook",
  security: [],
  middleware: [boundedRequestBody(256 * 1024)] as const,
  request: {
    params: z.object({
      pairingId: z.string().regex(/^[a-z0-9]{1,64}$/),
      binding: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    body: {
      required: true,
      content: { "application/json": { schema: event } },
    },
  },
  responses: {
    204: { description: "Delivery accepted" },
    400: errorResponse("Invalid webhook"),
    401: errorResponse("Invalid Jira webhook signature"),
    404: errorResponse("Webhook unavailable"),
    408: errorResponse("Request body timed out"),
    413: errorResponse("Request body is too large"),
    503: errorResponse("Delivery could not be persisted"),
  },
});

export const jiraWebhookRoutes = apiRouter().openapi(route, async (c) => {
  const deliveryId = c.req.header("x-atlassian-webhook-identifier");
  if (!deliveryId || !/^[\x21-\x7e]{1,200}$/.test(deliveryId)) {
    throw new HTTPException(400, {
      message: "Invalid Jira webhook delivery identifier",
    });
  }
  const event = c.req.valid("json");
  const accepted = await receiveJiraWebhook({
    ...c.req.valid("param"),
    authorization: c.req.header("Authorization"),
    deliveryId,
    event,
  });
  if (!accepted)
    throw new HTTPException(404, { message: "Webhook unavailable" });
  return c.body(null, 204);
});
