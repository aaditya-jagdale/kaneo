import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import type { markdownToJiraAdf } from "./markdown-to-adf";
import { jiraEntityId } from "./read-jira-comment";

const propertyKey = "kaneo.sync";
const marker = z.object({
  attemptId: z.string().uuid(),
  correlationId: z.string().uuid(),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
type CommentMarker = z.infer<typeof marker>;
type Scope = { cloudId: string; issueId: string; pairingId: string };
type Access = Scope & { accessToken: string; signal?: AbortSignal };

export function jiraCommentMarker(
  secret: string,
  scope: Scope,
  attemptId: string,
  correlationId: string,
): CommentMarker {
  return {
    attemptId,
    correlationId,
    signature: createHmac("sha256", secret)
      .update(
        JSON.stringify([
          "create_comment",
          scope.cloudId,
          scope.pairingId,
          scope.issueId,
          attemptId,
          correlationId,
        ]),
      )
      .digest("hex"),
  };
}

function request(input: Access, path: string, init?: RequestInit) {
  return withoutOutboundTelemetry(() =>
    fetch(
      "https://api.atlassian.com/ex/jira/" +
        encodeURIComponent(input.cloudId) +
        "/rest/api/3/" +
        path,
      {
        ...init,
        headers: {
          Authorization: "Bearer " + input.accessToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        redirect: "error",
        signal: input.signal ?? AbortSignal.timeout(10_000),
      },
    ),
  );
}
function commentsPath(input: Access) {
  return "issue/" + jiraEntityId.parse(input.issueId) + "/comment";
}

export async function postJiraComment(
  input: Access,
  body: NonNullable<ReturnType<typeof markdownToJiraAdf>>,
  property: CommentMarker,
) {
  try {
    const response = await request(input, commentsPath(input), {
      method: "POST",
      body: JSON.stringify({
        body: {
          ...body,
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Posted from Kaneo through the connected Jira account.",
                },
              ],
            },
            ...body.content,
          ],
        },
        properties: [{ key: propertyKey, value: property }],
      }),
    });
    if (response.ok) {
      const { id } = z
        .object({ id: jiraEntityId })
        .parse(await readBoundedJson(response, 256 * 1024));
      return { state: "created", id } as const;
    }
    void response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const requested =
        retry && /^\d+$/.test(retry)
          ? Date.now() + Number(retry) * 1000
          : Date.parse(retry ?? "");
      return {
        state: "retry",
        retryAt: new Date(
          Math.max(
            Date.now() + 1_000,
            Number.isFinite(requested) ? requested : Date.now() + 30_000,
          ),
        ),
      } as const;
    }
    if ([400, 401, 403, 404, 413, 422].includes(response.status))
      return { state: "rejected" } as const;
  } catch {
    // Jira may have accepted the comment before the response was lost.
  }
  return { state: "unknown" } as const;
}

export async function readJiraCommentCreateEvidence(
  input: Access & { commentId: string; requireEvidenceAccess?: boolean },
) {
  const commentId = jiraEntityId.parse(input.commentId);
  const [comment, property] = await Promise.all([
    request(input, commentsPath(input) + "/" + commentId),
    request(input, "comment/" + commentId + "/properties/" + propertyKey),
  ]);
  if (!comment.ok || !property.ok) {
    void comment.body?.cancel().catch(() => {});
    void property.body?.cancel().catch(() => {});
    if (
      [comment, property].some(
        (response) =>
          !response.ok &&
          response.status !== 404 &&
          (input.requireEvidenceAccess ||
            ![401, 403].includes(response.status)),
      )
    )
      throw new Error("Jira comment evidence is unavailable");
    return null;
  }
  const [data, signed] = await Promise.all([
    readBoundedJson(comment, 256 * 1024),
    readBoundedJson(property, 16 * 1024),
  ]);
  const observed = z
    .object({
      id: jiraEntityId,
      created: z.string(),
      author: z.object({ accountId: z.string() }),
      visibility: z.null().optional(),
      parentId: z.null().optional(),
      jsdPublic: z.literal(true).optional(),
    })
    .safeParse(data);
  const stored = z.object({ value: marker }).safeParse(signed);
  if (!observed.success || !stored.success || observed.data.id !== commentId)
    return null;
  return {
    createdAt: Date.parse(observed.data.created),
    creatorId: observed.data.author.accountId,
    marker: stored.data.value,
  };
}

export async function jiraPostedCommentMatches(
  input: Access & { commentId: string },
  expected: CommentMarker,
  creatorId: string,
  attemptedAt: number,
) {
  const evidence = await readJiraCommentCreateEvidence(input);
  return (
    evidence !== null &&
    Date.now() - attemptedAt <= 86_400_000 &&
    jiraCommentCreateEvidenceMatches(evidence, expected, creatorId, attemptedAt)
  );
}

export function jiraCommentCreateEvidenceMatches(
  evidence: NonNullable<
    Awaited<ReturnType<typeof readJiraCommentCreateEvidence>>
  >,
  expected: CommentMarker,
  creatorId: string,
  attemptedAt: number,
) {
  const { createdAt, marker: actual } = evidence;
  return (
    evidence.creatorId === creatorId &&
    Number.isFinite(createdAt) &&
    createdAt >= attemptedAt - 10_000 &&
    createdAt <= attemptedAt + 120_000 &&
    actual.attemptId === expected.attemptId &&
    actual.correlationId === expected.correlationId &&
    timingSafeEqual(
      Buffer.from(actual.signature, "hex"),
      Buffer.from(expected.signature, "hex"),
    )
  );
}
