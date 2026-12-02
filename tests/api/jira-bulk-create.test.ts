import { expect, it, vi } from "vite-plus/test";
import { bulkCreateJiraIssues } from "../../apps/api/src/jira-sync/bulk-create-issues";

it("attributes a partial Jira bulk response by verified properties and preserves unmatched issue IDs", async () => {
  const entries = ["one", "two", "three"].map((taskId) => ({
    taskId,
    title: taskId,
    attemptId: "attempt-" + taskId,
    correlationId: "correlation-" + taskId,
  }));
  let properties: { value: { signature: string } }[] = [];
  const transport = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/bulk")) {
      properties = JSON.parse(options!.body as string).issueUpdates.map(
        (item: { properties: typeof properties }) => item.properties[0],
      );
      return Response.json({
        issues: [{ id: "102" }, { id: "100" }],
        errors: [{ failedElementNumber: 1 }],
      });
    }
    if (url.includes("/100/")) return Response.json(properties[0]);
    return Response.json({
      value: { ...properties[2]!.value, signature: "incorrect" },
    });
  });
  vi.stubGlobal("fetch", transport);
  try {
    const input = {
      cloudId: "cloud",
      pairingId: "pairing",
      projectId: "10",
      issueTypeId: "20",
      accessToken: "token",
      correlationSecret: "synthetic-secret",
      entries,
    };
    expect(await bulkCreateJiraIssues(input)).toEqual({
      outcomes: [
        { taskId: "one", state: "confirmed", jiraIssueId: "100" },
        { taskId: "two", state: "rejected" },
        { taskId: "three", state: "unknown" },
      ],
      unassignedIssueIds: ["102"],
    });
    transport.mockRejectedValueOnce(new Error("connection timed out"));
    expect((await bulkCreateJiraIssues(input)).outcomes).toEqual(
      entries.map(({ taskId }) => ({ taskId, state: "unknown" })),
    );
    expect(
      transport.mock.calls.filter(([url]) => url.endsWith("/bulk")),
    ).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
