import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraDestinationSchema } from "./board-destinations";

const row = z.object({
  key: z.string(),
  allowedValues: z.unknown().optional(),
  operations: z.array(z.string()).optional(),
});
const fields = z.object({
  fields: z.array(row).max(50),
  startAt: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

type JiraMetadata = { cloudId: string; accessToken: string };
async function readMetadata(input: JiraMetadata, path: string) {
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(
        "https://api.atlassian.com/ex/jira/" +
          encodeURIComponent(input.cloudId) +
          "/rest/api/3/issue/" +
          path,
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
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if ([401, 403, 404].includes(response.status))
        throw new HTTPException(403, {
          message: "Jira issue metadata is inaccessible",
        });
      throw new Error();
    }
    return await readBoundedJson(response, 512 * 1024);
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(502, {
      message: "Jira issue metadata could not be verified",
    });
  }
}

const allowed = z.array(jiraDestinationSchema).max(200);

export async function readJiraCreatePriorities(
  input: JiraMetadata & { jiraProjectId: string; issueTypeId: string },
) {
  const path =
    "createmeta/" +
    encodeURIComponent(input.jiraProjectId) +
    "/issuetypes/" +
    encodeURIComponent(input.issueTypeId);
  let startAt = 0;
  for (let page = 0; page < 5; page++) {
    const result = fields.safeParse(
      await readMetadata(
        input,
        path +
          "?" +
          new URLSearchParams({ startAt: String(startAt), maxResults: "50" }),
      ),
    );
    if (!result.success || result.data.startAt !== startAt) break;
    const priority = result.data.fields.find(({ key }) => key === "priority");
    if (priority)
      return priority.operations?.includes("set")
        ? (allowed.safeParse(priority.allowedValues).data ?? [])
        : [];
    startAt += result.data.fields.length;
    if (startAt >= result.data.total) return [];
    if (!result.data.fields.length) break;
  }
  throw new HTTPException(502, {
    message: "Jira priority metadata could not be verified",
  });
}

export async function jiraIssueAllowsPriority(
  input: JiraMetadata & { issueId: string },
  priorityId: string,
) {
  const result = z
    .object({
      fields: z.object({ priority: row.omit({ key: true }).optional() }),
    })
    .safeParse(
      await readMetadata(
        input,
        encodeURIComponent(input.issueId) + "/editmeta",
      ),
    );
  const priority = result.data?.fields.priority;
  return (
    priority?.operations?.includes("set") === true &&
    (allowed
      .safeParse(priority.allowedValues)
      .data?.some(({ id }) => id === priorityId) ??
      false)
  );
}
