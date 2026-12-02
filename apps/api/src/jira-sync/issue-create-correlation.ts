import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";

export const jiraCorrelationPropertyKey = "kaneo.sync";
const marker = z.object({
  pairingId: z.string().min(1).max(64),
  attemptId: z.string().min(1).max(64),
  correlationId: z.string().min(1).max(64),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

export type JiraCreateMarker = z.infer<typeof marker>;

export function jiraCreateMarker(
  secret: string,
  scope: { cloudId: string; projectId: string; pairingId: string },
  attemptId: string,
  correlationId: string,
) {
  return {
    pairingId: scope.pairingId,
    attemptId,
    correlationId,
    signature: createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "create_issue",
          scope.cloudId,
          scope.projectId,
          scope.pairingId,
          attemptId,
          correlationId,
        ]),
      )
      .digest("hex"),
  };
}

export function matchesJiraCreateMarker(
  actual: JiraCreateMarker,
  expected: JiraCreateMarker,
) {
  return (
    actual.pairingId === expected.pairingId &&
    actual.attemptId === expected.attemptId &&
    actual.correlationId === expected.correlationId &&
    timingSafeEqual(
      Buffer.from(actual.signature, "hex"),
      Buffer.from(expected.signature, "hex"),
    )
  );
}

export async function readJiraCreateEvidence(input: {
  cloudId: string;
  issueId: string;
  accessToken: string;
  requireEvidenceAccess?: boolean;
}) {
  const path =
    "https://api.atlassian.com/ex/jira/" +
    encodeURIComponent(input.cloudId) +
    "/rest/api/3/issue/" +
    encodeURIComponent(input.issueId);
  const signal = AbortSignal.timeout(10_000);
  async function read(suffix: string) {
    const response = await withoutOutboundTelemetry(() =>
      fetch(path + suffix, {
        headers: {
          Authorization: "Bearer " + input.accessToken,
          Accept: "application/json",
        },
        signal,
        redirect: "error",
      }),
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (
        response.status === 404 ||
        (!input.requireEvidenceAccess && [401, 403].includes(response.status))
      )
        return null;
      throw new Error("Jira create evidence is unavailable");
    }
    return readBoundedJson(response, 64 * 1024);
  }
  const property = z
    .object({ value: marker })
    .safeParse(await read("/properties/" + jiraCorrelationPropertyKey));
  if (!property.success) return null;
  const issue = z
    .object({
      id: z.string(),
      fields: z.object({
        created: z.string(),
        security: z.null(),
        creator: z.object({ accountId: z.string() }),
        project: z.object({ id: z.string() }),
      }),
    })
    .safeParse(await read("?fields=created,creator,project,security"));
  if (!issue.success || issue.data.id !== input.issueId) return null;
  return {
    marker: property.data.value,
    createdAt: Date.parse(issue.data.fields.created),
    creatorId: issue.data.fields.creator.accountId,
    projectId: issue.data.fields.project.id,
  };
}
