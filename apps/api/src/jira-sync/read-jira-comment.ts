import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraAdfToMarkdown } from "./jira-adf";

export const jiraEntityId = z.string().regex(/^[1-9]\d{0,19}$/);
const commentSchema = z.object({
  id: jiraEntityId,
  body: z.unknown(),
  visibility: z.unknown().optional(),
  parentId: z.unknown().optional(),
  jsdPublic: z.boolean().optional(),
  author: z.object({ displayName: z.string() }).nullish(),
  created: z.string(),
});

type CommentAccess = {
  cloudId: string;
  issueId: string;
  accessToken: string;
};

function requestComments(input: CommentAccess, suffix: string) {
  return withoutOutboundTelemetry(() =>
    fetch(
      "https://api.atlassian.com/ex/jira/" +
        encodeURIComponent(input.cloudId) +
        "/rest/api/3/issue/" +
        jiraEntityId.parse(input.issueId) +
        "/comment" +
        suffix,
      {
        headers: {
          Authorization: "Bearer " + input.accessToken,
          Accept: "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    ),
  );
}

const commentPage = z.object({
  comments: z.array(z.object({ id: jiraEntityId })).max(20),
  startAt: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export async function readJiraCommentPage(
  input: CommentAccess,
  startAt: number,
  newestFirst = false,
) {
  const query = new URLSearchParams({
    startAt: String(startAt),
    maxResults: "20",
    orderBy: newestFirst ? "-created" : "created",
  });
  const response = await requestComments(input, "?" + query);
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if ([401, 403, 404].includes(response.status)) return null;
    throw new Error("Jira comments could not be listed");
  }
  const page = commentPage.parse(
    await readBoundedJson(response, 4 * 1024 * 1024),
  );
  if (
    page.startAt !== startAt ||
    (!page.comments.length && startAt < page.total)
  )
    throw new Error("Invalid Jira comment page");
  const next = startAt + page.comments.length;
  return { comments: page.comments, next: next < page.total ? next : null };
}

export async function readJiraComment(
  input: CommentAccess & { commentId: string },
) {
  const response = await requestComments(
    input,
    "/" + jiraEntityId.parse(input.commentId),
  );
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 404) return { state: "missing" } as const;
    if (response.status === 401 || response.status === 403)
      return { state: "hidden" } as const;
    throw new Error("Jira comment request failed");
  }
  const comment = commentSchema.parse(
    await readBoundedJson(response, 256 * 1024),
  );
  if (comment.id !== input.commentId)
    throw new Error("Unexpected Jira comment identity");
  // Child visibility can be inherited even if the child has no restriction.
  if (
    comment.visibility != null ||
    comment.parentId != null ||
    comment.jsdPublic === false
  )
    return { state: "hidden" } as const;
  const content = jiraAdfToMarkdown(comment.body);
  const createdAt = new Date(comment.created);
  if (!content || !Number.isFinite(createdAt.getTime()))
    return { state: "hidden" } as const;
  return {
    state: "visible",
    content,
    author: comment.author?.displayName.trim().slice(0, 120) || "Jira",
    createdAt,
  } as const;
}
