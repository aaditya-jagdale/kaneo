import { expect, it, vi } from "vite-plus/test";
import { checkJiraIssueVisibility } from "../../apps/api/src/jira-sync/check-issue-visibility";

it("requires both explicit unrestricted security metadata and board membership", async () => {
  const input = {
    cloudId: "cloud",
    boardId: "1",
    issueId: "100",
    accessToken: "access",
  };
  let fields: Record<string, unknown> = { security: null };
  let member = true;
  let boardStatus = 200;
  let issueStatus = 200;
  const transport = vi.fn(async (url: string) => {
    if (url.includes("/rest/api/3/issue/"))
      return Response.json({ id: "100", fields }, { status: issueStatus });
    expect(new URL(url).searchParams.get("jql")).toBe("id = 100");
    return Response.json(
      { issues: member ? [{ id: "100" }] : [] },
      { status: boardStatus },
    );
  });
  vi.stubGlobal("fetch", transport);
  try {
    expect(await checkJiraIssueVisibility(input)).toEqual({ visible: true });
    fields = { security: { id: "200" } };
    expect(await checkJiraIssueVisibility(input)).toMatchObject({
      visible: false,
      reason: "restricted",
    });
    fields = {};
    expect(await checkJiraIssueVisibility(input)).toMatchObject({
      visible: false,
      reason: "security_unverified",
    });
    fields = { security: null };
    member = false;
    expect(await checkJiraIssueVisibility(input)).toMatchObject({
      visible: false,
      reason: "membership_unverified",
      evidence: "outside_board",
    });
    issueStatus = 404;
    expect(await checkJiraIssueVisibility(input)).toMatchObject({
      visible: false,
      evidence: "issue_not_found",
    });
    boardStatus = 403;
    expect(await checkJiraIssueVisibility(input)).toMatchObject({
      visible: false,
      reason: "membership_unverified",
      evidence: undefined,
    });
    boardStatus = 429;
    await expect(checkJiraIssueVisibility(input)).rejects.toHaveProperty(
      "status",
      502,
    );
    const count = transport.mock.calls.length;
    expect(
      await checkJiraIssueVisibility({ ...input, issueId: "100 OR 1=1" }),
    ).toMatchObject({ visible: false });
    expect(transport).toHaveBeenCalledTimes(count);
  } finally {
    vi.unstubAllGlobals();
  }
});
