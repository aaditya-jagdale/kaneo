import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";

export async function writeJiraIssueFields(input: {
  cloudId: string;
  issueId: string;
  accessToken: string;
  fields: Record<string, unknown>;
}) {
  return writeJiraIssueMutation(input, {
    method: "PUT",
    suffix: "",
    body: { fields: input.fields },
  });
}

export async function writeJiraIssueMutation(
  input: { cloudId: string; issueId: string; accessToken: string },
  change: {
    method: "PUT" | "POST";
    suffix: "" | "/transitions" | "/assignee";
    body: unknown;
  },
) {
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(
        "https://api.atlassian.com/ex/jira/" +
          encodeURIComponent(input.cloudId) +
          "/rest/api/3/issue/" +
          encodeURIComponent(input.issueId) +
          change.suffix,
        {
          method: change.method,
          headers: {
            Authorization: "Bearer " + input.accessToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(change.body),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      ),
    );
    void response.body?.cancel().catch(() => {});
    if (response.ok) return { state: "accepted" } as const;
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const retryAt =
        retry && /^\d+$/.test(retry)
          ? Date.now() + Number(retry) * 1000
          : Date.parse(retry ?? "");
      return {
        state: "retry",
        retryAt: new Date(
          Math.max(
            Date.now() + 1_000,
            Number.isFinite(retryAt) ? retryAt : Date.now() + 30_000,
          ),
        ),
      } as const;
    }
    if ([400, 401, 403, 404, 409, 422].includes(response.status))
      return { state: "rejected" } as const;
  } catch {
    // Jira may have accepted the write before the response was lost.
  }
  return { state: "unknown" } as const;
}
