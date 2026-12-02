import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraWebhookCallbackHash } from "./webhook-registration-evidence";
import { commentWebhookEvents, issueWebhookEvents } from "./receive-webhook";

export class JiraWebhookMaintenanceError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter?: string | null,
  ) {
    super("Jira webhook maintenance failed");
  }
}

const listing = z.object({
  isLast: z.boolean(),
  startAt: z.number().int().nonnegative(),
  values: z
    .array(
      z.object({
        id: z.number().int().positive(),
        expirationDate: z.string(),
        url: z.string().optional(),
        events: z.array(z.string()).optional(),
        jqlFilter: z.string().optional(),
        fieldIdsFilter: z.array(z.string()).optional(),
        issuePropertyKeysFilter: z.array(z.string()).optional(),
      }),
    )
    .max(50),
});

function jiraWebhookApi(cloudId: string, accessToken: string) {
  const base =
    "https://api.atlassian.com/ex/jira/" +
    encodeURIComponent(cloudId) +
    "/rest/api/3/webhook";
  const signal = AbortSignal.timeout(25_000);
  async function request(suffix: string, init?: RequestInit) {
    const response = await withoutOutboundTelemetry(() =>
      fetch(base + suffix, {
        ...init,
        headers: {
          Authorization: "Bearer " + accessToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        signal,
        redirect: "error",
      }),
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new JiraWebhookMaintenanceError(
        response.status,
        response.headers.get("Retry-After"),
      );
    }
    return response;
  }
  async function* pages() {
    let startAt = 0;
    for (let index = 0; index < 5; index++) {
      const response = await request(
        "?" +
          new URLSearchParams({ startAt: String(startAt), maxResults: "25" }),
      );
      const data = listing.parse(await readBoundedJson(response, 256 * 1024));
      if (data.startAt !== startAt)
        throw new Error("Unexpected Jira webhook page");
      yield data.values;
      if (data.isLast) return;
      if (!data.values.length) throw new Error("Empty Jira webhook page");
      startAt += data.values.length;
    }
    throw new Error("Jira webhook pagination limit");
  }
  return { request, pages };
}

export async function readJiraMatchingWebhooks(
  cloudId: string,
  accessToken: string,
  callbackHash: string,
) {
  const matches = new Map<number, z.infer<typeof listing>["values"][number]>();
  for await (const page of jiraWebhookApi(cloudId, accessToken).pages())
    for (const candidate of page)
      if (
        candidate.url &&
        jiraWebhookCallbackHash(candidate.url) === callbackHash
      )
        matches.set(candidate.id, candidate);
  return [...matches.values()].map(({ url: _url, ...candidate }) => candidate);
}

export function jiraWebhookMaintenance(
  cloudId: string,
  accessToken: string,
  webhookId: number,
  expectedUrl: string,
) {
  const { request, pages } = jiraWebhookApi(cloudId, accessToken);
  return {
    async refresh() {
      const response = await request("/refresh", {
        method: "PUT",
        body: JSON.stringify({ webhookIds: [webhookId] }),
      });
      // The refresh endpoint can return success for an unrecognized ID.
      void response.body?.cancel().catch(() => {});
    },
    async observedExpiration() {
      for await (const page of pages()) {
        const match = page.find(({ id }) => id === webhookId);
        if (!match) continue;
        const required = [...issueWebhookEvents, ...commentWebhookEvents];
        if (
          match.url !== expectedUrl ||
          !required.every((event) => match.events?.includes(event))
        )
          return null;
        const expiresAt = new Date(match.expirationDate);
        return Number.isFinite(expiresAt.getTime()) ? expiresAt : null;
      }
      return null;
    },
  };
}
