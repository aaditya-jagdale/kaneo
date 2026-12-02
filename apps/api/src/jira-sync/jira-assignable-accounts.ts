import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraAccountId } from "./assignee-mapping";

export async function assertJiraAssignableAccounts(
  target: { cloudId: string; jiraProjectId: string },
  accessToken: string,
  accountIds: string[],
) {
  for (const accountId of accountIds) {
    const query = new URLSearchParams({
      accountId,
      project: target.jiraProjectId,
    });
    let users: { accountId: string; active: boolean }[];
    try {
      const response = await withoutOutboundTelemetry(() =>
        fetch(
          "https://api.atlassian.com/ex/jira/" +
            encodeURIComponent(target.cloudId) +
            "/rest/api/3/user/assignable/search?" +
            query,
          {
            headers: {
              Authorization: "Bearer " + accessToken,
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
            message: "Jira project assignees are inaccessible",
          });
        throw new Error();
      }
      users = z
        .array(z.object({ accountId: jiraAccountId, active: z.boolean() }))
        .parse(await readBoundedJson(response, 256 * 1024));
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      throw new HTTPException(502, {
        message: "Jira assignees could not be verified",
      });
    }
    if (!users.some((user) => user.accountId === accountId && user.active))
      throw new HTTPException(400, {
        message: "Select an assignable Jira account",
      });
  }
}
