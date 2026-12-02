import { expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createJiraBoardPairing } from "../../apps/api/src/jira-sync/create-board-pairing";
import { encryptSecret } from "../../apps/api/src/notification-preferences/secrets";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

it("creates and pairs a Jira board by project key, reusing remote resources after an interrupted pairing", async () => {
  await resetTestDatabase();
  const { user, workspace } = await createWorkspaceMember();
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-key");
  const [connection] = await db
    .insert(schema.jiraConnectionTable)
    .values({
      workspaceId: workspace.id,
      cloudId: "scratch-cloud",
      siteUrl: "https://scratch.atlassian.net",
      connectedAccountId: "scratch-account",
      credentialsEncrypted: encryptSecret(
        JSON.stringify({
          accessToken: "test-access",
          refreshToken: "test-refresh",
        }),
      )!,
      tokenExpiresAt: new Date(Date.now() + 600_000),
    })
    .returning();

  const types = {
    issueTypes: [
      { id: "8", name: "Bug", subtask: false, hierarchyLevel: 0 },
      { id: "9", name: "Task", subtask: false, hierarchyLevel: 0 },
    ],
  };
  let savedFilter: Record<string, unknown> | undefined;
  let boardCreated = false;
  let denyProject = true;
  let failPairing = true;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace("/ex/jira/scratch-cloud", "");
    switch (path) {
      case "/rest/api/3/project/SCRUM":
        return denyProject
          ? new Response(null, { status: 404 })
          : Response.json({ id: "10000" });
      case "/rest/api/3/issue/createmeta/10000/issuetypes":
        return Response.json(types);
      case "/rest/api/3/filter/my":
        return Response.json(savedFilter ? [savedFilter] : []);
      case "/rest/api/3/filter":
        savedFilter = { id: "20000", ...JSON.parse(String(init?.body)) };
        expect(savedFilter).toMatchObject({
          jql: "project = 10000 ORDER BY Rank ASC",
          sharePermissions: [],
        });
        return Response.json(savedFilter);
      case "/rest/agile/1.0/board/filter/20000":
        return Response.json({
          values: boardCreated ? [{ id: 42 }] : [],
          isLast: true,
        });
      case "/rest/agile/1.0/board":
        expect(JSON.parse(String(init?.body))).toMatchObject({
          filterId: 20000,
          type: "kanban",
          location: { type: "project", projectKeyOrId: "10000" },
        });
        boardCreated = true;
        return Response.json({ id: 42 }, { status: 201 });
      case "/rest/agile/1.0/board/42":
        return failPairing
          ? new Response(null, { status: 503 })
          : Response.json({ id: 42 });
      case "/rest/agile/1.0/board/42/project/full":
        return Response.json([{ id: "10000", name: "Scratch" }]);
      default:
        throw new Error("Unexpected Jira request: " + path);
    }
  });
  vi.stubGlobal("fetch", fetcher);
  const input = {
    projectId: project.id,
    connectionId: connection!.id,
    actorId: user.id,
    projectKey: " scrum ",
  };
  try {
    await expect(createJiraBoardPairing(input)).rejects.toMatchObject({
      status: 403,
      code: "JIRA_BOARD_PROJECT_DENIED",
    });
    denyProject = false;
    await expect(createJiraBoardPairing(input)).rejects.toHaveProperty(
      "status",
      502,
    );
    failPairing = false;
    await expect(createJiraBoardPairing(input)).resolves.toMatchObject({
      jiraBoardId: "42",
      issueTypeId: "9",
      state: "bootstrapping",
      bootstrapApproved: false,
    });
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === "POST"),
    ).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
