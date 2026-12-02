import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraAccountId } from "./assignee-mapping";
import { canonicalJiraLabels, jiraManagedLabelName } from "./label-names";
import { parseJiraDueDay } from "./issue-fields";
import { jiraAdfToMarkdown } from "./jira-adf";

const issueResponse = z.object({
  id: z.string(),
  fields: z.object({
    security: z.unknown().optional(),
    summary: z.string().min(1).max(255).optional(),
    status: z.object({ id: z.string().regex(/^\d+$/) }).optional(),
    duedate: z.unknown().optional(),
    description: z.unknown().optional(),
    priority: z.unknown().optional(),
    assignee: z.unknown().optional(),
    labels: z.unknown().optional(),
  }),
});
const boardResponse = z.object({
  issues: z.array(z.object({ id: z.string() })),
});
const externalId = /^[1-9]\d{0,19}$/;

type IssueRequest = {
  cloudId: string;
  boardId: string;
  issueId: string;
  accessToken: string;
};

async function readIssueAndVisibility(
  input: IssueRequest,
  includeTaskFields: boolean,
) {
  const { cloudId, boardId, issueId, accessToken } = input;
  if (!externalId.test(boardId) || !externalId.test(issueId)) {
    return { visible: false, reason: "invalid_identity" } as const;
  }
  const base =
    "https://api.atlassian.com/ex/jira/" + encodeURIComponent(cloudId);
  const boardQuery = new URLSearchParams({
    jql: "id = " + issueId,
    fields: "status",
    maxResults: "1",
    reconcileIssues: issueId,
  });

  async function read<T>(path: string, shape: z.ZodType<T>) {
    try {
      const response = await withoutOutboundTelemetry(() =>
        fetch(base + path, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        }),
      );
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404
      ) {
        void response.body?.cancel().catch(() => {});
        return { status: response.status, data: null } as const;
      }
      if (!response.ok) throw new Error();
      return {
        status: 200,
        data: shape.parse(await readBoundedJson(response, 1024 * 1024)),
      } as const;
    } catch {
      throw new HTTPException(502, {
        message: "Jira issue visibility could not be verified",
      });
    }
  }

  const [issueRead, boardRead] = await Promise.all([
    read(
      "/rest/api/3/issue/" +
        issueId +
        (includeTaskFields
          ? "?fields=security,summary,status,duedate,description,priority,assignee,labels"
          : "?fields=security"),
      issueResponse,
    ),
    read(
      "/rest/software/1.0/board/" + boardId + "/issue?" + boardQuery,
      boardResponse,
    ),
  ]);
  const issue = issueRead.data;
  const board = boardRead.data;
  const member = board?.issues.some(({ id }) => id === issueId);
  if (issue?.id !== issueId || !member) {
    const evidence =
      member === false
        ? issueRead.status === 404
          ? "issue_not_found"
          : issue?.id === issueId
            ? "outside_board"
            : undefined
        : undefined;
    return {
      visible: false,
      reason: "membership_unverified",
      evidence,
    } as const;
  }
  if (issue.fields.security !== null) {
    return {
      visible: false,
      reason:
        issue.fields.security === undefined
          ? "security_unverified"
          : "restricted",
    } as const;
  }
  return { visible: true, issue } as const;
}

export async function checkJiraIssueVisibility(input: IssueRequest) {
  const result = await readIssueAndVisibility(input, false);
  return result.visible ? ({ visible: true } as const) : result;
}

export async function readJiraIssueForSync(input: IssueRequest) {
  const result = await readIssueAndVisibility(input, true);
  if (!result.visible) return result;
  const { summary, status, duedate, description, priority, assignee } =
    result.issue.fields;
  if (!summary || !status)
    throw new HTTPException(502, {
      message: "Jira issue fields could not be read",
    });
  const labels = z.array(z.string()).safeParse(result.issue.fields.labels);
  const markdown = jiraAdfToMarkdown(description);
  return {
    visible: true,
    labels: labels.success
      ? canonicalJiraLabels(
          labels.data.filter(
            (label) => jiraManagedLabelName(label) !== undefined,
          ),
        )
      : undefined,
    assignee:
      assignee === null
        ? null
        : z.object({ accountId: jiraAccountId }).safeParse(assignee).data
            ?.accountId,
    priority:
      priority === null
        ? null
        : z
            .object({ id: z.string().regex(/^[1-9]\d{0,19}$/) })
            .safeParse(priority).data?.id,
    title: summary,
    statusId: status.id,
    dueDate:
      parseJiraDueDay(duedate) === undefined
        ? undefined
        : (duedate as string | null),
    description:
      description === null
        ? null
        : markdown === null
          ? undefined
          : markdown || null,
  } as const;
}
