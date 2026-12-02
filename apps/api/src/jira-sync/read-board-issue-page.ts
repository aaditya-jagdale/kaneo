import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";

export const jiraIssuePreviewSchema = z.object({
  id: z.string().regex(/^\d+$/),
  key: z.string(),
  title: z.string(),
});
const boardPage = z.object({
  issues: z
    .array(
      z.object({
        id: jiraIssuePreviewSchema.shape.id,
        key: jiraIssuePreviewSchema.shape.key,
        fields: z.object({
          summary: z.string(),
          security: z.unknown().optional(),
        }),
      }),
    )
    .max(20),
  nextPageToken: z.string().optional(),
  isLast: z.boolean(),
});

export async function readJiraBoardIssuePage(input: {
  cloudId: string;
  boardId: string;
  accessToken: string;
  nextPageToken?: string;
  jql?: string;
}) {
  const base =
    "https://api.atlassian.com/ex/jira/" + encodeURIComponent(input.cloudId);
  const path =
    "/rest/software/1.0/board/" + encodeURIComponent(input.boardId) + "/issue";
  const query = new URLSearchParams({
    fields: "summary,security",
    maxResults: "20",
  });
  if (input.nextPageToken) query.set("nextPageToken", input.nextPageToken);
  if (input.jql) query.set("jql", input.jql);
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(base + path + "?" + query, {
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      }),
    );
    if (!response.ok) void response.body?.cancel().catch(() => {});
    if ([401, 403, 404].includes(response.status)) {
      throw new HTTPException(403, {
        message: "The connected account cannot read this Jira board",
      });
    }
    if (!response.ok) throw new Error();
    const page = boardPage.parse(await readBoundedJson(response, 256 * 1024));
    if (
      !page.isLast &&
      (!page.nextPageToken || page.nextPageToken === input.nextPageToken)
    )
      throw new Error();
    return {
      issues: page.issues
        .filter(({ fields }) => fields.security === null)
        .map(({ id, key, fields }) => ({ id, key, title: fields.summary })),
      nextPageToken: page.isLast ? null : page.nextPageToken!,
    };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(502, {
      message: "Jira board preview could not be read",
    });
  }
}
