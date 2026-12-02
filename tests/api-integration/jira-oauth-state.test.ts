import { runJiraTaskAccessVerification } from "../../apps/api/src/jira-sync/verify-task-access-job";
import { readJiraBoardScope } from "../../apps/api/src/jira-sync/read-board-scope";
import { runJiraWebhookRegistrationRecovery } from "../../apps/api/src/jira-sync/recover-webhook-registration-job";
import { recoverExpiredJiraJobs } from "../../apps/api/src/jira-sync/recover-expired-jobs";
import { unresolvedCreateMayOwnIssue } from "../../apps/api/src/jira-sync/unresolved-issue-creates";
import { readRetiredIssueCreate } from "../../apps/api/src/jira-sync/retired-issue-create";
import { adoptLateJiraResumeIntents } from "../../apps/api/src/jira-sync/resume-pairing-jobs";
import { claimJiraJob } from "../../apps/api/src/jira-sync/claim-job";
import {
  beginJiraWrite,
  settleJiraJob,
} from "../../apps/api/src/jira-sync/settle-job";
import { runJiraWebhookCleanup } from "../../apps/api/src/jira-sync/webhook-cleanup-job";
import { expireJiraVisibility } from "../../apps/api/src/jira-sync/expire-visibility";
import { runJiraCommentPush } from "../../apps/api/src/jira-sync/push-comment-job";
import { runJiraCommentCreateRecovery } from "../../apps/api/src/jira-sync/recover-comment-create-job";
import createComment from "../../apps/api/src/activity/controllers/create-comment";
import deleteComment from "../../apps/api/src/activity/controllers/delete-comment";
import { runJiraIssueTransition } from "../../apps/api/src/jira-sync/transition-issue-job";
import reorderTasks from "../../apps/api/src/task/controllers/reorder-tasks";
import { runJiraWebhookRenewal } from "../../apps/api/src/jira-sync/renew-webhook-job";
import { scheduleJiraWebhookRenewals } from "../../apps/api/src/jira-sync/schedule-webhook-renewals";
import { runJiraBoardRepair } from "../../apps/api/src/jira-sync/repair-board-job";
import { jiraPairingRoutes } from "../../apps/api/src/jira-sync/pairing-routes";
import { runJiraIssueCreate } from "../../apps/api/src/jira-sync/create-issue-job";
import { runJiraIssueCreateRecovery } from "../../apps/api/src/jira-sync/recover-issue-create-job";
import createTask from "../../apps/api/src/task/controllers/create-task";
import deleteTask from "../../apps/api/src/task/controllers/delete-task";
import bulkUpdateTasks from "../../apps/api/src/task/controllers/bulk-update-tasks";
import moveTask from "../../apps/api/src/task/controllers/move-task";
import { runJiraIssuePush } from "../../apps/api/src/jira-sync/push-issue-job";
import { recordTaskMutation } from "../../apps/api/src/task/controllers/task-mutation-effects";
import updateTaskTitle from "../../apps/api/src/task/controllers/update-task-title";
import updateTaskDueDate from "../../apps/api/src/task/controllers/update-task-due-date";
import updateTaskDescription from "../../apps/api/src/task/controllers/update-task-description";
import createLabel from "../../apps/api/src/label/controllers/create-label";
import unassignLabelFromTask from "../../apps/api/src/label/controllers/unassign-label-from-task";
import updateLabel from "../../apps/api/src/label/controllers/update-label";
import getLabelsByTaskId from "../../apps/api/src/label/controllers/get-labels-by-task-id";
import getLabelsByWorkspaceId from "../../apps/api/src/label/controllers/get-labels-by-workspace-id";
import updateTaskAssignee from "../../apps/api/src/task/controllers/update-task-assignee";
import updateTaskPriority from "../../apps/api/src/task/controllers/update-task-priority";
import { runJiraBootstrapActivation } from "../../apps/api/src/jira-sync/activate-bootstrap";
import { runJiraIssueRefresh } from "../../apps/api/src/jira-sync/refresh-issue-job";
import { runJiraCommentRefresh } from "../../apps/api/src/jira-sync/refresh-comment-job";
import { runJiraCommentScan } from "../../apps/api/src/jira-sync/scan-comments-job";
import { Hono } from "hono";
import { workspaceAccess } from "../../apps/api/src/utils/workspace-access-middleware";
import getProjectTaskRelations from "../../apps/api/src/task-relation/controllers/get-project-task-relations";
import { runJiraCreatedIssueVerification } from "../../apps/api/src/jira-sync/verify-created-issue-job";
import { runJiraBootstrapExport } from "../../apps/api/src/jira-sync/bootstrap-export-job";
import { runJiraBootstrapIssue } from "../../apps/api/src/jira-sync/bootstrap-issue-job";
import { publishEvent, subscribeToEvent } from "../../apps/api/src/events";
import { canReceiveResourceNotification } from "../../apps/api/src/notification/resource-access";
import getActivitiesFromTaskId from "../../apps/api/src/activity/controllers/get-activities";
import getComments from "../../apps/api/src/comment/controllers/get-comments";
import updateComment from "../../apps/api/src/activity/controllers/update-comment";
import getTask from "../../apps/api/src/task/controllers/get-task";
import getTasks from "../../apps/api/src/task/controllers/get-tasks";
import { persistImportedJiraIssue } from "../../apps/api/src/jira-sync/persist-imported-issue";
import { runJiraBootstrapImport } from "../../apps/api/src/jira-sync/bootstrap-import-job";
import { sign } from "hono/jwt";
import { receiveJiraWebhook } from "../../apps/api/src/jira-sync/receive-webhook";
import { runJiraWebhookRegistration } from "../../apps/api/src/jira-sync/register-webhook-job";
import { jiraWebhookBinding } from "../../apps/api/src/jira-sync/webhook-binding";
import { previewJiraBootstrap } from "../../apps/api/src/jira-sync/preview-bootstrap";
import { approveJiraBootstrap } from "../../apps/api/src/jira-sync/approve-bootstrap";
import { disconnectJiraPairing } from "../../apps/api/src/jira-sync/disconnect-pairing";
import { getJiraPairing } from "../../apps/api/src/jira-sync/pairing-details";
import { createJiraPairing } from "../../apps/api/src/jira-sync/create-pairing";
import { listJiraBoards } from "../../apps/api/src/jira-sync/list-boards";
import { getJiraAccessToken } from "../../apps/api/src/jira-sync/access-token";
import {
  connectJiraWorkspace,
  listJiraConnections,
} from "../../apps/api/src/jira-sync/connect-workspace";
import { decryptSecret } from "../../apps/api/src/notification-preferences/secrets";
import { and, eq, sql } from "drizzle-orm";
import { expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import {
  consumeJiraOAuthState,
  createJiraOAuthState,
} from "../../apps/api/src/jira-sync/oauth-state";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";

it("binds Jira OAuth state to the initiator, workspace and callback, and consumes it once", async () => {
  await resetTestDatabase();
  const scope = {
    userId: "admin",
    workspaceId: "workspace",
    callbackUrl: "https://kaneo.example/api/jira/oauth/callback",
  };
  const replaced = await createJiraOAuthState(scope);
  const state = await createJiraOAuthState(scope);
  const [stored] = await db.select().from(schema.verificationTable);
  expect(stored.value).not.toContain(state);
  expect(await consumeJiraOAuthState(scope, replaced)).toBe(false);
  expect(
    await consumeJiraOAuthState({ ...scope, userId: "other" }, state),
  ).toBe(false);
  expect(
    await consumeJiraOAuthState({ ...scope, workspaceId: "other" }, state),
  ).toBe(false);
  expect(
    await consumeJiraOAuthState(
      { ...scope, callbackUrl: "https://other.example/callback" },
      state,
    ),
  ).toBe(false);
  const used = await Promise.all([
    consumeJiraOAuthState(scope, state),
    consumeJiraOAuthState(scope, state),
  ]);
  expect(used.filter(Boolean)).toHaveLength(1);

  const expired = await createJiraOAuthState(scope);
  await db
    .update(schema.verificationTable)
    .set({ expiresAt: new Date(0) })
    .where(eq(schema.verificationTable.id, stored.id));
  expect(await consumeJiraOAuthState(scope, expired)).toBe(false);
});

it("persists an authorized connection without returning OAuth tokens", async () => {
  await resetTestDatabase();
  const [workspace] = await db
    .insert(schema.workspaceTable)
    .values({
      name: "Sandbox",
      slug: "sandbox",
      createdAt: new Date(),
    })
    .returning();
  const scope = {
    workspaceId: workspace.id,
    userId: "admin",
    callbackUrl: "https://kaneo.example/jira/callback",
    siteUrl: "https://sandbox.atlassian.net",
  };
  const cloudId = "9de19139-014f-4cac-a1ec-69de8d90b2a5";
  vi.stubEnv("JIRA_OAUTH_CLIENT_ID", "client");
  vi.stubEnv("JIRA_OAUTH_CLIENT_SECRET", "secret");
  vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
  const transport = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        access_token: "private-access",
        refresh_token: "private-refresh",
        expires_in: 3600,
      }),
    )
    .mockResolvedValueOnce(
      Response.json([
        { id: cloudId, name: "Sandbox", url: scope.siteUrl, scopes: [] },
      ]),
    )
    .mockResolvedValueOnce(Response.json({ accountId: "jira-account" }));
  vi.stubGlobal("fetch", transport);
  try {
    const state = await createJiraOAuthState(scope);
    await expect(
      connectJiraWorkspace({
        ...scope,
        siteUrl: "https://other.atlassian.net",
        state,
        code: "code",
      }),
    ).rejects.toHaveProperty("status", 400);
    expect(transport).not.toHaveBeenCalled();
    const connected = await connectJiraWorkspace({
      ...scope,
      state,
      code: "code",
    });
    expect(connected).toEqual({
      id: expect.any(String),
      cloudId,
      siteUrl: scope.siteUrl,
      state: "active",
    });
    expect(await listJiraConnections(scope.workspaceId)).toEqual([connected]);
    expect(await listJiraConnections("another-workspace")).toEqual([]);
    const audit = schema.adminAuditLogTable;
    expect(
      await db
        .select({ targetId: audit.targetId, metadata: audit.metadata })
        .from(audit)
        .where(eq(audit.action, "jira.workspace_authorized")),
    ).toEqual([
      { targetId: scope.workspaceId, metadata: { connectionId: connected.id } },
    ]);
    const [row] = await db.select().from(schema.jiraConnectionTable);
    expect(row.connectedAccountId).toBe("jira-account");
    expect(row.credentialsEncrypted).not.toContain("private-access");
    expect(JSON.parse(decryptSecret(row.credentialsEncrypted)!)).toEqual({
      accessToken: "private-access",
      refreshToken: "private-refresh",
    });
    await expect(
      connectJiraWorkspace({ ...scope, state, code: "code" }),
    ).rejects.toHaveProperty("status", 400);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(await getJiraAccessToken(row.id, scope.workspaceId)).toBe(
      "private-access",
    );
    await expect(
      getJiraAccessToken(row.id, "another-workspace"),
    ).rejects.toHaveProperty("status", 409);
    await db
      .update(schema.jiraConnectionTable)
      .set({ tokenExpiresAt: new Date(0) })
      .where(eq(schema.jiraConnectionTable.id, row.id));
    transport.mockResolvedValueOnce(
      Response.json({
        access_token: "rotated-access",
        refresh_token: "rotated-refresh",
        expires_in: 3600,
      }),
    );
    expect(await getJiraAccessToken(row.id, scope.workspaceId)).toBe(
      "rotated-access",
    );
    expect(await getJiraAccessToken(row.id, scope.workspaceId)).toBe(
      "rotated-access",
    );
    expect(transport).toHaveBeenCalledTimes(4);
    await expect(
      listJiraBoards("another-workspace", row.id, 0),
    ).rejects.toHaveProperty("status", 404);
    transport.mockResolvedValueOnce(
      Response.json({
        values: [{ id: 1, name: "Sandbox", type: "scrum", self: "ignored" }],
        startAt: 0,
        isLast: false,
      }),
    );
    expect(await listJiraBoards(scope.workspaceId, row.id, 0)).toEqual({
      boards: [{ id: 1, name: "Sandbox", type: "scrum" }],
      nextStartAt: 1,
    });
    expect(transport.mock.calls[4][0].toString()).toBe(
      "https://api.atlassian.com/ex/jira/" +
        cloudId +
        "/rest/agile/1.0/board?startAt=0&maxResults=50",
    );

    const [project, second] = await db
      .insert(schema.projectTable)
      .values([
        { workspaceId: scope.workspaceId, name: "First", slug: "first" },
        { workspaceId: scope.workspaceId, name: "Second", slug: "second" },
      ])
      .returning();
    const [todoColumn, doneColumn, foreignColumn] = await db
      .insert(schema.columnTable)
      .values([
        { projectId: project.id, name: "To do", slug: "to-do", position: 0 },
        { projectId: project.id, name: "Done", slug: "done", position: 1 },
        { projectId: second.id, name: "Other", slug: "other", position: 0 },
      ])
      .returning();
    for (let attempt = 0; attempt < 4; attempt++) {
      transport.mockResolvedValueOnce(Response.json({ id: 1 }));
      transport.mockResolvedValueOnce(
        Response.json({
          isLast: true,
          values: [{ id: "10000", name: "Sandbox" }],
        }),
      );
      if (attempt < 3)
        transport.mockResolvedValueOnce(
          Response.json({
            issueTypes: [{ id: "10001", name: "Task", subtask: false }],
          }),
        );
    }
    const pairing = {
      projectId: project.id,
      connectionId: row.id,
      jiraBoardId: "1",
      jiraProjectId: "10000",
      issueTypeId: "10001",
    };
    await db.insert(schema.projectIssueProviderTable).values({
      projectId: project.id,
      provider: "github",
    });
    await expect(createJiraPairing(pairing)).rejects.toMatchObject({
      status: 409,
      code: "ISSUE_PROVIDER_CONFLICT",
    });
    await db
      .delete(schema.projectIssueProviderTable)
      .where(eq(schema.projectIssueProviderTable.projectId, project.id));
    const created = await createJiraPairing(pairing);
    expect(created).toMatchObject({
      state: "bootstrapping",
      visibilityGate: "quarantined",
    });
    await expect(
      createJiraPairing({ ...pairing, projectId: second.id }),
    ).rejects.toHaveProperty("status", 409);
    await expect(
      createJiraPairing({
        ...pairing,
        projectId: second.id,
        jiraProjectId: "99999",
      }),
    ).rejects.toHaveProperty("status", 400);
    expect(await db.select().from(schema.projectIssueProviderTable)).toEqual([
      { projectId: project.id, provider: "jira" },
    ]);
    const [localTask, linkedTask] = await db
      .insert(schema.taskTable)
      .values([
        { projectId: project.id, number: 1, title: "Local candidate" },
        { projectId: project.id, number: 2, title: "Already linked" },
      ])
      .returning();
    await db.insert(schema.jiraIssueLinkTable).values({
      projectSyncId: created.id,
      taskId: linkedTask.id,
      jiraIssueId: "200",
      snapshot: {},
    });
    transport.mockResolvedValueOnce(
      Response.json({
        isLast: false,
        nextPageToken: "cursor",
        issues: [
          {
            id: "201",
            key: "SCRUM-1",
            fields: { summary: "Visible", security: null },
          },
          {
            id: "202",
            key: "SCRUM-2",
            fields: { summary: "Restricted", security: { id: "1" } },
          },
          { id: "203", key: "SCRUM-3", fields: { summary: "Unknown" } },
        ],
      }),
    );
    function mockBoardScope(
      jql = "project = SCRUM ORDER BY Rank ASC",
      boardId = 1,
    ) {
      transport.mockResolvedValueOnce(
        Response.json({
          id: boardId,
          filter: { id: "10020" },
          columnConfig: {
            columns: [
              { name: "To do", statuses: [{ id: "301" }] },
              { name: "Done", statuses: [{ id: "302" }] },
              { name: "Review", statuses: [{ id: "303" }] },
            ],
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json([{ id: "10000", name: "Sandbox" }]),
      );
      transport.mockResolvedValueOnce(Response.json({ id: "10020", jql }));
    }
    const jiraPriorities = [
      { id: "41", name: "High" },
      { id: "42", name: "Highest" },
    ];
    function mockCreatePriorities() {
      transport.mockResolvedValueOnce(
        Response.json({
          startAt: 0,
          total: 1,
          fields: [
            {
              key: "priority",
              operations: ["set"],
              allowedValues: jiraPriorities,
            },
          ],
        }),
      );
    }
    mockBoardScope();
    mockCreatePriorities();
    const preview = await previewJiraBootstrap({
      projectId: project.id,
      pairingId: created.id,
    });
    expect(preview).toEqual({
      tasks: [{ id: localTask.id, title: "Local candidate" }],
      nextTaskId: null,
      issues: [{ id: "201", key: "SCRUM-1", title: "Visible" }],
      nextPageToken: "cursor",
      scopeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      jiraPriorities,
      kaneoPriorities: ["no-priority", "low", "medium", "high", "urgent"],
      jiraStatuses: [
        { id: "301", columnName: "To do" },
        { id: "302", columnName: "Done" },
        { id: "303", columnName: "Review" },
      ],
      kaneoColumns: [
        { id: todoColumn.id, name: todoColumn.name },
        { id: doneColumn.id, name: doneColumn.name },
      ],
    });
    const [author] = await db
      .insert(schema.userTable)
      .values({ name: "Commenter", email: "commenter@example.test" })
      .returning();
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: scope.workspaceId,
      userId: author.id,
      role: "owner",
      joinedAt: new Date(),
    });
    const [otherAssignee] = await db
      .insert(schema.userTable)
      .values({ name: "Other assignee", email: "other-assignee@example.test" })
      .returning();
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: scope.workspaceId,
      userId: otherAssignee.id,
      role: "member",
      joinedAt: new Date(),
    });
    function mockAssignableAccounts() {
      for (const accountId of ["jira-commenter", "jira-other"]) {
        transport.mockImplementationOnce(async (url) => {
          const request = new URL(url);
          expect(request.pathname).toMatch(/user\/assignable\/search$/);
          expect(request.searchParams.get("accountId")).toBe(accountId);
          return Response.json([{ accountId, active: true }]);
        });
      }
    }
    const approval = {
      projectId: project.id,
      pairingId: created.id,
      approvedBy: "admin",
      scopeHash: preview.scopeHash,
      statusMapping: { "301": todoColumn.id, "302": doneColumn.id },
      priorityMapping: { "41": "high", "42": "urgent" },
      assigneeMapping: {
        "jira-commenter": author.id,
        "jira-other": otherAssignee.id,
      },
    };
    await expect(
      approveJiraBootstrap({ ...approval, projectId: second.id }),
    ).rejects.toHaveProperty("status", 409);
    mockBoardScope("project = SCRUM AND resolution is EMPTY");
    await expect(approveJiraBootstrap(approval)).rejects.toHaveProperty(
      "status",
      409,
    );
    mockBoardScope();
    mockAssignableAccounts();
    mockCreatePriorities();
    await expect(
      approveJiraBootstrap({
        ...approval,
        statusMapping: { "301": foreignColumn.id },
      }),
    ).rejects.toHaveProperty("status", 400);
    mockBoardScope();
    mockAssignableAccounts();
    mockCreatePriorities();
    await approveJiraBootstrap(approval);
    await approveJiraBootstrap({ ...approval, approvedBy: "other" });
    const queued = await db.select().from(schema.jiraJobTable);
    expect(queued).toMatchObject([
      {
        projectSyncId: created.id,
        generation: 1,
        type: "register_webhook",
        state: "pending",
      },
    ]);
    expect(
      await db
        .select({ approvedAt: schema.jiraProjectSyncTable.approvedAt })
        .from(schema.jiraProjectSyncTable),
    ).toEqual([{ approvedAt: expect.any(Date) }]);
    expect(await getJiraPairing(project.id)).toEqual({
      ...created,
      bootstrapApproved: true,
      webhookExpiresAt: null,
      webhookCleanupPending: false,
      lastWebhookAt: null,
      lastRepairAt: null,
      bootstrapPhase: "registering",
      queuedJobs: 1,
      oldestPendingAt: queued[0]!.createdAt,
      linkedIssues: 1,
      expiredIssues: 0,
      expiredComments: 0,
      repairState: null,
      webhookDegraded: false,
    });
    vi.stubEnv("JIRA_WEBHOOK_SECRET", "callback-secret");
    vi.stubEnv("JIRA_WEBHOOK_ORIGIN", "https://api.kaneo.example");
    const receipt = {
      pairingId: created.id,
      binding: jiraWebhookBinding("callback-secret", created.id, 1),
      authorization: "Bearer " + (await sign({}, "secret")),
      deliveryId: "first-delivery",
      event: {
        webhookEvent: "jira:issue_updated" as const,
        matchedWebhookIds: [55],
        issue: { id: "200" },
      },
    };
    await expect(receiveJiraWebhook(receipt)).rejects.toHaveProperty(
      "status",
      503,
    );
    mockBoardScope();
    transport.mockImplementationOnce(async (_url, options) => {
      const [inFlight] = await db.select().from(schema.jiraJobTable);
      expect(inFlight.operationState).toBe("in_flight");
      expect(JSON.parse(options.body)).toMatchObject({
        url:
          "https://api.kaneo.example/api/jira/webhooks/" +
          created.id +
          "/" +
          jiraWebhookBinding("callback-secret", created.id, 1),
        webhooks: [
          {
            jqlFilter: "project IN (10000)",
            events: expect.arrayContaining([
              "comment_updated",
              "jira:issue_created",
            ]),
          },
        ],
      });
      return Response.json({
        webhookRegistrationResult: [{ createdWebhookId: 55 }],
      });
    });
    expect(await runJiraWebhookRegistration("bootstrap-worker")).toBe(true);
    expect(await runJiraWebhookRegistration("bootstrap-worker")).toBe(false);
    expect(await db.select().from(schema.jiraJobTable)).toMatchObject([
      { state: "done", operationState: "confirmed" },
    ]);
    const [registeredPairing] = await db
      .select()
      .from(schema.jiraProjectSyncTable);
    expect(registeredPairing).toMatchObject({
      webhookId: "55",
      webhookExpiresAt: expect.any(Date),
      state: "bootstrapping",
    });
    expect(await getJiraPairing(project.id)).toMatchObject({
      bootstrapPhase: "waiting_for_delivery",
      queuedJobs: 0,
      oldestPendingAt: null,
    });
    expect(
      await Promise.all([
        receiveJiraWebhook(receipt),
        receiveJiraWebhook(receipt),
      ]),
    ).toEqual([true, true]);
    const jobs = await db.select().from(schema.jiraJobTable);
    expect(
      jobs.find(({ type }) => type === "bootstrap_export")?.payload,
    ).toEqual({
      taskIds: [localTask.id],
      requiresLegacyReview: false,
    });
    expect(jobs.map(({ type }) => type).sort()).toEqual([
      "bootstrap_export",
      "bootstrap_import",
      "refresh_issue",
      "register_webhook",
    ]);
    expect(await getJiraPairing(project.id)).toMatchObject({
      bootstrapPhase: "importing",
      queuedJobs: 3,
    });
    expect(await db.select().from(schema.jiraProjectSyncTable)).toMatchObject([
      {
        bootstrapCheckpoint: { verifiedAt: expect.any(String) },
        state: "bootstrapping",
        visibilityGate: "quarantined",
      },
    ]);
    transport.mockResolvedValueOnce(
      Response.json({
        isLast: false,
        nextPageToken: "next-issues",
        issues: [
          {
            id: "201",
            key: "SCRUM-1",
            fields: { summary: "Eligible", security: null },
          },
        ],
      }),
    );
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("nextPageToken")).toBe(
        "next-issues",
      );
      return Response.json({
        isLast: true,
        issues: [
          {
            id: "201",
            key: "SCRUM-1",
            fields: { summary: "Duplicate", security: null },
          },
          {
            id: "202",
            key: "SCRUM-2",
            fields: { summary: "Restricted", security: { id: "1" } },
          },
        ],
      });
    });
    expect(await runJiraBootstrapImport("bootstrap-worker")).toBe(true);
    expect(await runJiraBootstrapImport("replacement-worker")).toBe(true);
    expect(await runJiraBootstrapImport("replacement-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "bootstrap_issue")),
    ).toMatchObject([{ payload: { issueId: "201" }, state: "pending" }]);
    expect(await db.select().from(schema.jiraProjectSyncTable)).toMatchObject([
      {
        bootstrapCheckpoint: {
          verifiedAt: expect.any(String),
          enumeratedAt: expect.any(String),
        },
        state: "bootstrapping",
      },
    ]);
    await db
      .update(schema.projectTable)
      .set({ lastTaskNumber: 2 })
      .where(eq(schema.projectTable.id, project.id));
    const newIssue = {
      projectSyncId: created.id,
      projectId: project.id,
      cloudId,
      issueId: "201",
      title: "Imported candidate",
      jiraStatusId: "301",
    };
    transport.mockResolvedValueOnce(
      Response.json({
        id: "201",
        fields: {
          security: null,
          summary: "Imported candidate",
          labels: ["jira-only", "kaneo-imported"],
          assignee: { accountId: "jira-commenter" },
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    expect(await runJiraBootstrapExport("bootstrap-worker")).toBe(false);
    expect(await runJiraBootstrapIssue("bootstrap-worker")).toBe(true);
    expect(await runJiraBootstrapIssue("bootstrap-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "bootstrap_issue")),
    ).toMatchObject([{ state: "done" }]);
    await updateTaskAssignee({
      id: localTask.id,
      userId: author.id,
      currentUserId: author.id,
    });
    await createLabel(
      "exported",
      "#64748b",
      localTask.id,
      scope.workspaceId,
      author.id,
    );
    await createLabel(
      "Local only",
      "#64748b",
      localTask.id,
      scope.workspaceId,
      author.id,
    );
    let correlation: unknown;
    mockBoardScope();
    transport.mockImplementationOnce(async (_url, options) => {
      const [exportJob] = await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "bootstrap_export"));
      expect(exportJob.operationState).toBe("in_flight");
      expect(exportJob.payload).toMatchObject({
        attempts: [{ taskId: localTask.id, attemptId: expect.any(String) }],
      });
      const updates = JSON.parse(options.body).issueUpdates;
      expect(updates).toHaveLength(1);
      expect(updates[0].fields).toMatchObject({
        summary: "Local candidate",
        labels: ["kaneo-exported"],
        assignee: { accountId: "jira-commenter" },
      });
      correlation = updates[0].properties[0].value;
      return Response.json({ issues: [{ id: "901" }], errors: [] });
    });
    transport.mockImplementationOnce(async () =>
      Response.json({ value: correlation }),
    );
    expect(await runJiraBootstrapExport("bootstrap-worker")).toBe(true);
    expect(await runJiraBootstrapExport("bootstrap-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "bootstrap_export")),
    ).toMatchObject([
      {
        state: "done",
        payload: {
          outcomes: [
            { taskId: localTask.id, state: "confirmed", jiraIssueId: "901" },
          ],
        },
      },
    ]);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "bootstrap_export_verify")),
    ).toMatchObject([
      { state: "pending", payload: { taskId: localTask.id, issueId: "901" } },
    ]);
    const [importedLink] = await db
      .select()
      .from(schema.jiraIssueLinkTable)
      .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "201"));
    expect(importedLink).toMatchObject({
      visibility: "ok",
      verifiedAt: expect.any(Date),
      snapshot: {
        title: "Imported candidate",
        statusId: "301",
        labels: '["kaneo-imported"]',
      },
    });
    const { project: moveDestination } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    await expect(
      moveTask({
        taskId: importedLink.taskId,
        destinationProjectId: moveDestination.id,
        currentUserId: author.id,
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Jira-linked tasks cannot be moved to another project",
    });
    expect(
      await db.transaction((tx) => persistImportedJiraIssue(tx, newIssue)),
    ).toEqual({ taskId: importedLink.taskId, outcome: "existing" });
    await expect(getTask(importedLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    expect((await getTasks(project.id)).pagination.total).toBe(1);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ state: "active", visibilityGate: "open" })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    await db
      .update(schema.jiraIssueLinkTable)
      .set({ visibility: "ok", verifiedAt: new Date() })
      .where(eq(schema.jiraIssueLinkTable.id, importedLink.id));
    expect(
      (await getLabelsByTaskId(importedLink.taskId)).map(({ name }) => name),
    ).toEqual(["imported"]);
    expect(await getTask(importedLink.taskId)).toMatchObject({
      title: "Imported candidate",
      userId: author.id,
    });
    expect((await getTasks(project.id)).pagination.total).toBe(2);
    expect(
      (await getTasks(project.id, { publicOnly: true })).pagination.total,
    ).toBe(1);
    const [comment] = await db
      .insert(schema.activityTable)
      .values({
        taskId: importedLink.taskId,
        userId: author.id,
        type: "comment",
        content: "Jira comment",
      })
      .returning();
    const [commentLink] = await db
      .insert(schema.jiraCommentLinkTable)
      .values({
        issueLinkId: importedLink.id,
        commentId: comment.id,
        jiraCommentId: "99",
        origin: "jira",
      })
      .returning();
    const visibilityApp = new Hono<{ Variables: { userId: string } }>();
    visibilityApp.use("*", async (c, next) => {
      c.set("userId", c.req.header("x-test-user") ?? author.id);
      await next();
    });
    visibilityApp.get("/task/:id", workspaceAccess.fromTask(), (c) =>
      c.text("visible"),
    );
    visibilityApp.route("/jira", jiraPairingRoutes);
    await db.insert(schema.taskRelationTable).values({
      sourceTaskId: localTask.id,
      targetTaskId: importedLink.taskId,
      relationType: "subtask",
    });
    expect(
      (await visibilityApp.request("/task/" + importedLink.taskId)).status,
    ).toBe(200);
    expect(await getProjectTaskRelations(project.id)).toHaveLength(1);
    const receive = vi.fn(async () => {});
    const eventType = "comment.jira_visibility_test";
    const eventPayload = {
      id: comment.id,
      taskId: importedLink.taskId,
      content: comment.content,
    };
    await subscribeToEvent(eventType, receive);
    await publishEvent(eventType, eventPayload, { waitForHandlers: true });
    expect(receive).not.toHaveBeenCalled();
    expect(
      await canReceiveResourceNotification(
        author.id,
        importedLink.taskId,
        "task",
      ),
    ).toBe(true);
    expect(await getComments(importedLink.taskId)).toEqual([]);
    expect(
      await getActivitiesFromTaskId(importedLink.taskId, author.id),
    ).toEqual([]);
    await db
      .update(schema.jiraCommentLinkTable)
      .set({ visibility: "ok", verifiedAt: new Date() })
      .where(eq(schema.jiraCommentLinkTable.id, commentLink.id));
    expect(await getComments(importedLink.taskId)).toMatchObject([
      { id: comment.id },
    ]);
    expect(
      await getActivitiesFromTaskId(importedLink.taskId, author.id),
    ).toMatchObject([{ id: comment.id }]);
    await publishEvent(eventType, eventPayload, { waitForHandlers: true });
    expect(receive).toHaveBeenCalledOnce();
    await expect(
      updateComment(author.id, comment.id, "edited"),
    ).rejects.toHaveProperty("status", 404);
    const remoteComment = {
      id: "98",
      author: { displayName: "Jira author" },
      created: "2025-01-01T12:00:00.000+0000",
      body: {
        type: "doc",
        version: 1,
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Remote comment" },
              { type: "mention", attrs: { id: author.id } },
              {
                type: "media",
                attrs: { url: "https://private.example/asset" },
              },
            ],
          },
        ],
      },
    };
    async function deliverComment(
      deliveryId: string,
      webhookEvent: "comment_created" | "comment_updated" | "comment_deleted",
      response: Response,
    ) {
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId,
          event: {
            ...receipt.event,
            issue: { id: "201" },
            webhookEvent,
            comment: { id: "98" },
          },
        }),
      ).toBe(true);
      transport.mockResolvedValueOnce(
        Response.json({ id: "201", fields: { security: null } }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "201" }] }),
      );
      transport.mockResolvedValueOnce(response);
      expect(await runJiraCommentRefresh("comment-worker")).toBe(true);
    }
    await deliverComment(
      "comment-one",
      "comment_created",
      Response.json(remoteComment),
    );
    const [remoteLink] = await db
      .select()
      .from(schema.jiraCommentLinkTable)
      .where(eq(schema.jiraCommentLinkTable.jiraCommentId, "98"));
    expect(await getComments(importedLink.taskId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: remoteLink.commentId,
          userId: null,
          content: "Remote comment[Jira mention][Jira attachment]",
          user: { name: "Jira author", image: null },
        }),
      ]),
    );
    await deliverComment(
      "comment-two",
      "comment_updated",
      Response.json({
        ...remoteComment,
        visibility: { type: "role", value: "Administrators" },
      }),
    );
    expect(await getComments(importedLink.taskId)).toMatchObject([
      { id: comment.id },
    ]);
    await deliverComment(
      "comment-three",
      "comment_updated",
      Response.json(remoteComment),
    );
    await db
      .update(schema.jiraCommentLinkTable)
      .set({ verifiedAt: new Date(0) })
      .where(eq(schema.jiraCommentLinkTable.id, remoteLink.id));
    expect(await getJiraPairing(project.id)).toMatchObject({
      expiredIssues: 0,
      expiredComments: 1,
    });
    expect(await getComments(importedLink.taskId)).toMatchObject([
      { id: comment.id },
    ]);
    expect(await expireJiraVisibility()).toBe(0);
    await deliverComment(
      "comment-four",
      "comment_deleted",
      new Response(null, { status: 404 }),
    );
    await deliverComment(
      "comment-five",
      "comment_updated",
      Response.json(remoteComment),
    );
    expect(await getComments(importedLink.taskId)).toMatchObject([
      { id: comment.id },
    ]);
    expect(
      await db
        .select()
        .from(schema.jiraCommentLinkTable)
        .where(eq(schema.jiraCommentLinkTable.id, remoteLink.id)),
    ).toMatchObject([{ tombstonedAt: expect.any(Date), visibility: "hidden" }]);
    await db
      .update(schema.jiraIssueLinkTable)
      .set({ verifiedAt: new Date(0) })
      .where(eq(schema.jiraIssueLinkTable.id, importedLink.id));
    expect(await getJiraPairing(project.id)).toMatchObject({
      expiredIssues: 1,
      expiredComments: 0,
    });
    await expect(getTask(importedLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    await publishEvent(eventType, eventPayload, { waitForHandlers: true });
    expect(receive).toHaveBeenCalledOnce();
    expect(
      await canReceiveResourceNotification(
        author.id,
        importedLink.taskId,
        "task",
      ),
    ).toBe(false);
    expect(await getComments(importedLink.taskId)).toEqual([]);
    expect(
      await getActivitiesFromTaskId(importedLink.taskId, author.id),
    ).toEqual([]);
    expect(
      (await visibilityApp.request("/task/" + importedLink.taskId)).status,
    ).toBe(404);
    expect(await getProjectTaskRelations(project.id)).toEqual([]);
    const invalidate = vi.fn(async () => {});
    await subscribeToEvent("jira.visibility_expired", invalidate);
    expect(await expireJiraVisibility()).toBe(1);
    expect(invalidate).toHaveBeenCalledWith({
      projectId: project.id,
      hiddenTaskIds: [importedLink.taskId],
      initiatorId: undefined,
    });
    expect(await expireJiraVisibility()).toBe(0);
    mockBoardScope();
    transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
    transport.mockResolvedValueOnce(Response.json({ issues: [] }));
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    const refresh = {
      ...receipt,
      deliveryId: "issue-renamed",
      event: { ...receipt.event, issue: { id: "201" } },
    };
    expect(await receiveJiraWebhook(refresh)).toBe(true);
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({
        id: "201",
        fields: {
          security: null,
          summary: "Renamed in Jira",
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    expect(await getTask(importedLink.taskId)).toMatchObject({
      title: "Renamed in Jira",
    });
    await db
      .update(schema.taskTable)
      .set({ title: "Local edit" })
      .where(eq(schema.taskTable.id, importedLink.taskId));
    expect(
      await receiveJiraWebhook({ ...refresh, deliveryId: "unchanged-title" }),
    ).toBe(true);
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({
        id: "201",
        fields: {
          security: null,
          summary: "Renamed in Jira",
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    expect(await getTask(importedLink.taskId)).toMatchObject({
      title: "Local edit",
    });
    expect(
      await receiveJiraWebhook({ ...refresh, deliveryId: "issue-restricted" }),
    ).toBe(true);
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({ id: "201", fields: { security: { id: "1" } } }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    await expect(getTask(importedLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    expect(
      (await getLabelsByWorkspaceId(scope.workspaceId, author.id)).some(
        ({ name }) => name === "imported",
      ),
    ).toBe(false);
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(await runJiraIssueRefresh("sync-worker")).toBe(false);
    const verifyAccess = (
      ownerProject = project.id,
      userId = otherAssignee.id,
    ) =>
      visibilityApp.request(
        "/jira/" + ownerProject + "/tasks/" + importedLink.taskId + "/access",
        {
          method: "POST",
          headers: { "x-test-user": userId },
        },
      );
    const beforeDenied = transport.mock.calls.length;
    expect((await verifyAccess(second.id)).status).toBe(404);
    expect((await verifyAccess(project.id, "outside-workspace")).status).toBe(
      404,
    );
    expect(transport.mock.calls).toHaveLength(beforeDenied);

    await db.insert(schema.jiraJobTable).values({
      projectSyncId: created.id,
      generation: 1,
      type: "task_access_claim_test",
      aggregateKey: JSON.stringify([cloudId, "201"]),
    });
    const sameIssue = await claimJiraJob("task-access-test", [
      "task_access_claim_test",
    ]);
    expect(sameIssue).toBeTruthy();
    expect(await (await verifyAccess()).json()).toEqual({ status: "pending" });
    expect(transport.mock.calls).toHaveLength(beforeDenied);
    expect(await settleJiraJob(sameIssue!, { state: "done" })).toBe(true);
    mockBoardScope();
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("fields")).toBe("security");
      return Response.json({ id: "201", fields: { security: { id: "1" } } });
    });
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("jql")).toBe("id = 201");
      return Response.json({ issues: [{ id: "201" }] });
    });
    expect(await runJiraTaskAccessVerification("task-access-test")).toBe(true);
    await expect(getTask(importedLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    const beforeCooldown = transport.mock.calls.length;
    expect(await (await verifyAccess()).json()).toEqual({
      status: "unavailable",
    });
    expect(transport.mock.calls).toHaveLength(beforeCooldown);

    await db
      .update(schema.jiraJobTable)
      .set({ runAt: new Date(0) })
      .where(eq(schema.jiraJobTable.type, "verify_task_access"));
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({ id: "201", fields: { security: null } }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    expect(await (await verifyAccess()).json()).toEqual({ status: "visible" });
    expect(await getTask(importedLink.taskId)).toMatchObject({
      title: "Local edit",
    });
    expect(await getComments(importedLink.taskId)).toEqual([]);
    const [knownScan] = await db
      .select({ id: schema.jiraJobTable.id })
      .from(schema.jiraJobTable)
      .where(
        and(
          eq(schema.jiraJobTable.type, "scan_comments"),
          sql`${schema.jiraJobTable.payload}->'knownAfterId' = 'null'::jsonb`,
          sql`${schema.jiraJobTable.payload}->>'issueId' = '201'`,
        ),
      );
    expect(knownScan).toBeTruthy();
    await db
      .update(schema.jiraJobTable)
      .set({ runAt: new Date(0) })
      .where(eq(schema.jiraJobTable.id, knownScan!.id));
    const beforeKnownComments = transport.mock.calls.length;
    expect(await runJiraCommentScan("task-access-comment-worker")).toBe(true);
    expect(transport.mock.calls).toHaveLength(beforeKnownComments);
    const [knownComment] = await db
      .update(schema.jiraJobTable)
      .set({ runAt: new Date(0) })
      .where(
        eq(
          schema.jiraJobTable.dedupeKey,
          JSON.stringify(["scan_comment", knownScan!.id, "99"]),
        ),
      )
      .returning({ id: schema.jiraJobTable.id });
    expect(knownComment).toBeTruthy();

    transport.mockResolvedValueOnce(
      Response.json({ id: "201", fields: { security: null } }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "201" }] }));
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/201\/comment\/99$/);
      return Response.json({
        ...remoteComment,
        id: "99",
        visibility: { type: "role", value: "Administrators" },
      });
    });
    expect(await runJiraCommentRefresh("task-access-comment-worker")).toBe(
      true,
    );
    expect(await getComments(importedLink.taskId)).toEqual([]);
    const deleteEvent = {
      ...refresh,
      event: { ...refresh.event, webhookEvent: "jira:issue_deleted" as const },
    };
    for (const status of [403, 404]) {
      expect(
        await receiveJiraWebhook({
          ...deleteEvent,
          deliveryId: "delete-event-" + status,
        }),
      ).toBe(true);
      mockBoardScope();
      transport.mockResolvedValueOnce(new Response(null, { status }));
      transport.mockResolvedValueOnce(Response.json({ issues: [] }));
      expect(await runJiraIssueRefresh("delete-event-worker")).toBe(true);
      const [current] = await db
        .select()
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.id, importedLink.id));
      expect(current?.tombstonedAt).toEqual(
        status === 404 ? expect.any(Date) : null,
      );
    }
    await expect(getTask(importedLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    expect(
      await db
        .select({ id: schema.taskTable.id })
        .from(schema.taskTable)
        .where(eq(schema.taskTable.id, importedLink.taskId)),
    ).toHaveLength(1);
    expect(
      await db.transaction((tx) => persistImportedJiraIssue(tx, newIssue)),
    ).toEqual({ outcome: "tombstoned" });
    for (const [index, remove] of [
      (taskId: string) => deleteTask(taskId, author.id),
      (taskId: string) =>
        bulkUpdateTasks({
          taskIds: [taskId],
          operation: "delete",
          userId: author.id,
        }),
    ].entries()) {
      const jiraIssue = { ...newIssue, issueId: String(9500 + index) };
      const local = await db.transaction((tx) =>
        persistImportedJiraIssue(tx, jiraIssue),
      );
      if (local.outcome !== "created") throw new Error("Expected a new task");
      const scope = eq(schema.jiraIssueLinkTable.taskId, local.taskId);
      await db
        .update(schema.jiraIssueLinkTable)
        .set({ visibility: "ok", verifiedAt: new Date() })
        .where(scope);
      await remove(local.taskId);
      expect(invalidate).toHaveBeenLastCalledWith({
        projectId: project.id,
        hiddenTaskIds: [local.taskId],
        initiatorId: undefined,
      });
      expect(
        await db.select().from(schema.jiraIssueLinkTable).where(scope),
      ).toMatchObject([
        {
          tombstonedAt: expect.any(Date),
          visibility: "hidden",
          verifiedAt: null,
        },
      ]);
      expect(
        await db
          .select()
          .from(schema.taskTable)
          .where(eq(schema.taskTable.id, local.taskId)),
      ).toEqual([]);
      expect(
        await db.transaction((tx) => persistImportedJiraIssue(tx, jiraIssue)),
      ).toEqual({ outcome: "tombstoned" });
    }
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ state: "bootstrapping", visibilityGate: "quarantined" })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    expect(await runJiraBootstrapImport("bootstrap-worker")).toBe(false);
    expect(await runJiraCommentScan("bootstrap-worker")).toBe(false);
    transport.mockResolvedValueOnce(
      Response.json({
        id: "901",
        fields: {
          security: null,
          summary: "Local candidate",
          labels: ["kaneo-exported"],
          assignee: { accountId: "jira-commenter" },
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "901" }] }));
    expect(await runJiraCreatedIssueVerification("bootstrap-worker")).toBe(
      true,
    );
    expect(await runJiraCreatedIssueVerification("bootstrap-worker")).toBe(
      false,
    );
    expect(
      await db
        .select()
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "901")),
    ).toMatchObject([
      {
        taskId: localTask.id,
        snapshot: {
          title: "Local candidate",
          statusId: "301",
          labels: '["kaneo-exported"]',
        },
        visibility: "ok",
        verifiedAt: expect.any(Date),
      },
    ]);
    expect(
      await receiveJiraWebhook({ ...receipt, deliveryId: "before-watermark" }),
    ).toBe(true);
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("jql")).toMatch(/^updated >= \d+$/);
      return Response.json({
        isLast: true,
        issues: [
          {
            id: "902",
            key: "SCRUM-902",
            fields: { summary: "Catch-up candidate", security: null },
          },
        ],
      });
    });
    expect(await runJiraBootstrapImport("bootstrap-worker")).toBe(true);
    expect(await runJiraBootstrapImport("replacement-worker")).toBe(false);
    expect(
      await receiveJiraWebhook({ ...receipt, deliveryId: "after-watermark" }),
    ).toBe(true);
    expect(
      await db
        .select({ payload: schema.jiraJobTable.payload })
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.state, "pending")),
    ).toEqual(
      expect.arrayContaining([
        { payload: { issueId: "902", bootstrapDrain: true } },
        {
          payload: {
            issueId: "200",
            event: "jira:issue_updated",
            bootstrapDrain: true,
          },
        },
        { payload: { issueId: "200", event: "jira:issue_updated" } },
      ]),
    );
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "bootstrapping",
      visibilityGate: "quarantined",
    });
    expect(await runJiraBootstrapActivation("activation-worker")).toBe(false);
    for (let count = 0; count < 2; count++) {
      mockBoardScope();
      transport.mockImplementationOnce(async (url) => {
        const id = new URL(url).pathname.split("/").at(-1);
        return id === "902"
          ? Response.json({
              id,
              fields: {
                summary: "Catch-up candidate",
                security: null,
                status: { id: "301" },
                duedate: null,
                description: null,
                priority: { id: "41" },
                assignee: null,
              },
            })
          : new Response(null, { status: 404 });
      });
      transport.mockImplementationOnce(async (url) => {
        const jql = new URL(url).searchParams.get("jql");
        return Response.json({
          issues: jql === "id = 902" ? [{ id: "902" }] : [],
        });
      });
      expect(await runJiraIssueRefresh("bootstrap-worker")).toBe(true);
    }
    expect(await runJiraIssueRefresh("bootstrap-worker")).toBe(false);
    const [caughtUpLink] = await db
      .select()
      .from(schema.jiraIssueLinkTable)
      .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "902"));
    expect(caughtUpLink).toMatchObject({
      visibility: "ok",
      verifiedAt: expect.any(Date),
    });
    await expect(getTask(caughtUpLink.taskId)).rejects.toHaveProperty(
      "status",
      404,
    );
    // The tombstoned issue has no readable comment history.
    expect(await runJiraCommentScan("bootstrap-worker")).toBe(true);
    function mockCommentParent(id: string) {
      transport.mockResolvedValueOnce(
        Response.json({ id, fields: { security: null } }),
      );
      transport.mockResolvedValueOnce(Response.json({ issues: [{ id }] }));
    }
    mockCommentParent("901");
    transport.mockResolvedValueOnce(
      Response.json({ startAt: 0, total: 0, comments: [] }),
    );
    expect(await runJiraCommentScan("bootstrap-worker")).toBe(true);
    for (const [offset, commentId] of ["971", "972"].entries()) {
      mockCommentParent("902");
      transport.mockImplementationOnce(async (url) => {
        const request = new URL(url);
        expect(request.pathname).toMatch(/\/issue\/902\/comment$/);
        expect(request.searchParams.get("startAt")).toBe(String(offset));
        return Response.json({
          startAt: offset,
          total: 2,
          comments: [
            { id: commentId, body: "The list response is not persisted" },
          ],
        });
      });
      expect(await runJiraCommentScan("bootstrap-worker")).toBe(true);
    }
    expect(await runJiraCommentScan("bootstrap-worker")).toBe(false);
    mockCommentParent("902");
    transport.mockResolvedValueOnce(
      Response.json({ ...remoteComment, id: "971" }),
    );
    expect(await runJiraCommentRefresh("bootstrap-worker")).toBe(true);
    mockCommentParent("902");
    transport.mockResolvedValueOnce(
      Response.json({
        ...remoteComment,
        id: "972",
        visibility: { type: "role", value: "Administrators" },
      }),
    );
    expect(await runJiraCommentRefresh("bootstrap-worker")).toBe(true);
    expect(await runJiraCommentRefresh("bootstrap-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraCommentLinkTable)
        .where(eq(schema.jiraCommentLinkTable.issueLinkId, caughtUpLink.id)),
    ).toMatchObject([{ jiraCommentId: "971", visibility: "ok" }]);
    expect(await getComments(caughtUpLink.taskId)).toEqual([]);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ webhookExpiresAt: new Date(0) })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    expect(await runJiraBootstrapActivation("activation-worker")).toBe(false);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ webhookExpiresAt: registeredPairing.webhookExpiresAt })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    const [review] = await db
      .insert(schema.jiraJobTable)
      .values({
        type: "bootstrap_export",
        aggregateKey: JSON.stringify(["bootstrap", created.id]),
        projectSyncId: created.id,
        generation: registeredPairing.generation,
        state: "needs_review",
        operationState: "outcome_unknown",
      })
      .returning({ id: schema.jiraJobTable.id });
    expect(await runJiraBootstrapActivation("activation-worker")).toBe(false);
    await db
      .delete(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.id, review.id));
    mockBoardScope("project = SCRUM AND resolution is EMPTY");
    expect(await runJiraBootstrapActivation("activation-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "paused",
      visibilityGate: "quarantined",
    });
    expect(await getComments(caughtUpLink.taskId)).toEqual([]);
    const [activationReview] = await db
      .select()
      .from(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.type, "activate_bootstrap"));
    expect(activationReview).toMatchObject({
      state: "needs_review",
      lastErrorCode: "bootstrap_scope_changed",
    });

    await db
      .update(schema.jiraProjectSyncTable)
      .set({ state: "bootstrapping" })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    await db
      .update(schema.jiraJobTable)
      .set({ state: "pending" })
      .where(eq(schema.jiraJobTable.id, activationReview.id));
    mockBoardScope();
    const activations = await Promise.all([
      runJiraBootstrapActivation("activation-worker"),
      runJiraBootstrapActivation("activation-worker"),
    ]);
    expect(activations.filter(Boolean)).toHaveLength(1);
    expect(await getTask(caughtUpLink.taskId)).toMatchObject({
      title: "Catch-up candidate",
    });
    expect(await getComments(caughtUpLink.taskId)).toHaveLength(1);
    const titleEdit = { id: caughtUpLink.taskId, currentUserId: author.id };
    await expect(
      db.transaction(async (tx) => {
        const [previous] = await tx
          .select()
          .from(schema.taskTable)
          .where(eq(schema.taskTable.id, titleEdit.id));
        await tx
          .update(schema.taskTable)
          .set({ title: "Rolled back" })
          .where(eq(schema.taskTable.id, titleEdit.id));
        await recordTaskMutation(
          tx,
          previous,
          { title: "Rolled back" },
          author.id,
        );
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");
    expect(await runJiraIssuePush("push-worker")).toBe(false);
    expect(await getTask(titleEdit.id)).toMatchObject({
      title: "Catch-up candidate",
    });

    const mockRemoteTitle = (summary: string) => {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: { security: null, summary, status: { id: "301" } },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    };
    await updateTaskTitle({ ...titleEdit, title: "First local edit" });
    mockBoardScope();
    mockRemoteTitle("Catch-up candidate");
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/902$/);
      expect(options.method).toBe("PUT");
      expect(JSON.parse(options.body)).toEqual({
        fields: { summary: "First local edit" },
      });
      expect(
        await db
          .select()
          .from(schema.jiraJobTable)
          .where(eq(schema.jiraJobTable.type, "push_issue")),
      ).toMatchObject([{ operationState: "in_flight" }]);
      await updateTaskTitle({ ...titleEdit, title: "Newer local edit" });
      return new Response(null, { status: 204 });
    });
    mockRemoteTitle("First local edit");
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      title: "Newer local edit",
    });
    mockBoardScope();
    mockRemoteTitle("First local edit");
    transport.mockImplementationOnce(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({
        fields: { summary: "Newer local edit" },
      });
      return new Response(null, { status: 204 });
    });
    mockRemoteTitle("Newer local edit");
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    await updateTaskTitle({ ...titleEdit, title: "Conflicting local edit" });
    mockBoardScope();
    mockRemoteTitle("Independent Jira edit");
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      title: "Independent Jira edit",
    });
    expect(
      await db
        .select({ metadata: audit.metadata })
        .from(audit)
        .where(eq(audit.action, "jira.issue_field_conflict")),
    ).toContainEqual({
      metadata: { pairingId: created.id, taskId: titleEdit.id, field: "title" },
    });
    expect(await runJiraIssuePush("push-worker")).toBe(false);
    await updateTaskDueDate({
      ...titleEdit,
      dueDate: new Date("2026-03-08T23:45:00Z"),
    });
    function mockRemoteDueDate(duedate: string | null) {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            summary: "Independent Jira edit",
            status: { id: "301" },
            security: null,
            duedate,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    }
    mockBoardScope();
    mockRemoteDueDate(null);
    transport.mockImplementationOnce(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({
        fields: { duedate: "2026-03-08" },
      });
      return new Response(null, { status: 204 });
    });
    mockRemoteDueDate("2026-03-08");
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      dueDate: new Date("2026-03-08T23:45:00Z"),
    });
    expect(
      await receiveJiraWebhook({
        ...receipt,
        deliveryId: "due-date-cleared",
        event: { ...receipt.event, issue: { id: "902" } },
      }),
    ).toBe(true);
    // The earlier, post-cutoff event remains queued until activation.
    mockBoardScope();
    transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
    transport.mockResolvedValueOnce(Response.json({ issues: [] }));
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    mockBoardScope();
    mockRemoteDueDate(null);
    expect(await runJiraIssueRefresh("sync-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({ dueDate: null });
    const markdown = "## A heading\n\nHello **world**";
    await updateTaskDescription({ ...titleEdit, description: markdown });
    mockBoardScope();
    const mockRemoteDescription = (description: unknown) => {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            security: null,
            summary: "Independent Jira edit",
            status: { id: "301" },
            description,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    };
    mockRemoteDescription(null);
    let submittedDescription: unknown;
    transport.mockImplementationOnce(async (_url, options) => {
      submittedDescription = JSON.parse(options.body).fields.description;
      expect(submittedDescription).toMatchObject({
        type: "doc",
        version: 1,
        content: [{ type: "heading" }, { type: "paragraph" }],
      });
      return new Response(null, { status: 204 });
    });
    transport.mockImplementationOnce(async () =>
      Response.json({
        id: "902",
        fields: {
          security: null,
          summary: "Independent Jira edit",
          status: { id: "301" },
          description: submittedDescription,
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "902" }] }));
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      description: markdown,
    });
    const repairApp = new Hono<{ Variables: { userId: string } }>();
    repairApp.use("*", async (c, next) => {
      c.set("userId", c.req.header("x-test-user") ?? author.id);
      await next();
    });
    repairApp.route("/", jiraPairingRoutes);
    const repairPath = "/" + project.id + "/pairing/" + created.id + "/repair";
    const reviewsPath =
      "/" + project.id + "/pairing/" + created.id + "/reviews";
    const queueReview = (
      jobId: string,
      candidateId: string,
      actorId = author.id,
    ) =>
      repairApp.request(reviewsPath + "/" + jobId + "/candidate", {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": actorId },
        body: JSON.stringify({ candidateId }),
      });
    const deniedRepair = await repairApp.request(repairPath, {
      method: "POST",
      headers: { "x-test-user": "outside-workspace" },
    });
    expect(deniedRepair.status).toBe(404);
    const queuedRepair = await repairApp.request(repairPath, {
      method: "POST",
    });
    expect(queuedRepair.status).toBe(202);
    const { repairId } = await queuedRepair.json();
    expect(
      await (await repairApp.request(repairPath, { method: "POST" })).json(),
    ).toEqual({ repairId });
    expect(await getJiraPairing(project.id)).toMatchObject({
      repairState: "pending",
      lastRepairAt: null,
    });
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({
        isLast: true,
        issues: [
          {
            id: "901",
            key: "SCRUM-901",
            fields: { summary: "Missed Jira title", security: null },
          },
        ],
      }),
    );
    expect(await runJiraBoardRepair("repair-worker")).toBe(true);
    expect(await runJiraBoardRepair("repair-worker")).toBe(true);
    for (let index = 0; index < 3; index++) {
      mockBoardScope();
      transport.mockImplementationOnce(async (url) => {
        const id = new URL(url).pathname.split("/").at(-1);
        if (id === "200") return new Response(null, { status: 404 });
        return Response.json({
          id,
          fields: {
            summary:
              id === "901" ? "Missed Jira title" : "Independent Jira edit",
            status: { id: "301" },
            security: null,
          },
        });
      });
      transport.mockImplementationOnce(async (url) => {
        const jql = new URL(url).searchParams.get("jql");
        const id = jql?.slice(5);
        return Response.json({ issues: id === "200" ? [] : [{ id }] });
      });
      expect(await runJiraIssueRefresh("repair-worker")).toBe(true);
    }
    for (let index = 0; index < 2; index++) {
      transport.mockImplementationOnce(async (url) =>
        Response.json({
          id: new URL(url).pathname.split("/").at(-1),
          fields: { security: null },
        }),
      );
      transport.mockImplementationOnce(async (url) =>
        Response.json({
          issues: [{ id: new URL(url).searchParams.get("jql")?.slice(5) }],
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ startAt: 0, total: 0, comments: [] }),
      );
    }
    for (let index = 0; index < 4; index++)
      expect(await runJiraCommentScan("repair-worker")).toBe(true);
    mockCommentParent("902");
    transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await runJiraCommentRefresh("repair-worker")).toBe(true);
    expect(await runJiraBoardRepair("replacement-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      repairState: "done",
      lastRepairAt: expect.any(Date),
    });
    expect(await getTask(localTask.id)).toMatchObject({
      title: "Missed Jira title",
    });
    expect(await getComments(titleEdit.id)).toEqual([]);
    await db
      .update(schema.taskTable)
      .set({ status: "done", columnId: doneColumn.id, position: 8 })
      .where(eq(schema.taskTable.id, localTask.id));
    for (const statusId of ["302", "303"]) {
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId: "jira-status-" + statusId,
          event: { ...receipt.event, issue: { id: "902" } },
        }),
      ).toBe(true);
      mockBoardScope();
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            summary: "Independent Jira edit",
            status: { id: statusId },
            security: null,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
      expect(await runJiraIssueRefresh("status-worker")).toBe(true);
      expect(await getTask(titleEdit.id)).toMatchObject({
        status: "done",
        columnId: doneColumn.id,
        position: 9,
      });
    }
    function mockStatus(statusId: string) {
      mockBoardScope();
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            summary: "Independent Jira edit",
            status: { id: statusId },
            security: null,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    }
    await reorderTasks(
      project.id,
      [{ id: titleEdit.id, position: 43, status: "to-do" }],
      author.id,
    );
    mockStatus("303");
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/902\/transitions$/);
      expect(options?.method).toBeUndefined();
      return Response.json({
        transitions: [{ id: "11", to: { id: "301" }, isAvailable: true }],
      });
    });
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/902\/transitions$/);
      expect(options.method).toBe("POST");
      expect(JSON.parse(options.body)).toEqual({ transition: { id: "11" } });
      expect(
        await db
          .select()
          .from(schema.jiraJobTable)
          .where(eq(schema.jiraJobTable.type, "transition_issue")),
      ).toMatchObject([{ operationState: "in_flight" }]);
      return new Response(null, { status: 204 });
    });
    transport.mockResolvedValueOnce(
      Response.json({
        id: "902",
        fields: {
          summary: "Independent Jira edit",
          status: { id: "301" },
          security: null,
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "902" }] }));
    expect(await runJiraIssueTransition("transition-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      status: "to-do",
      columnId: todoColumn.id,
      position: 43,
    });
    await reorderTasks(
      project.id,
      [{ id: titleEdit.id, position: 44 }],
      author.id,
    );
    expect(await runJiraIssueTransition("transition-worker")).toBe(false);
    await reorderTasks(
      project.id,
      [{ id: titleEdit.id, position: 45, status: "done" }],
      author.id,
    );
    mockStatus("301");
    transport.mockResolvedValueOnce(Response.json({ transitions: [] }));
    expect(await runJiraIssueTransition("transition-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      status: "to-do",
      columnId: todoColumn.id,
    });
    expect(await runJiraIssueTransition("transition-worker")).toBe(false);
    await reorderTasks(
      project.id,
      [{ id: titleEdit.id, position: 46, status: "done" }],
      author.id,
    );
    mockStatus("302");
    expect(await runJiraIssueTransition("transition-worker")).toBe(true);
    expect(await getTask(titleEdit.id)).toMatchObject({
      status: "done",
      columnId: doneColumn.id,
      position: 46,
    });
    expect(await getTask(titleEdit.id)).toMatchObject({ priority: "high" });
    await updateTaskPriority({ ...titleEdit, priority: "urgent" });
    mockBoardScope();
    function mockPriority(priorityId: string) {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            security: null,
            summary: "Independent Jira edit",
            status: { id: "302" },
            priority: { id: priorityId },
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    }
    mockPriority("41");
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/902\/editmeta$/);
      return Response.json({
        fields: {
          priority: { operations: ["set"], allowedValues: jiraPriorities },
        },
      });
    });
    transport.mockImplementationOnce(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({
        fields: { priority: { id: "42" } },
      });
      return new Response(null, { status: 204 });
    });
    mockPriority("42");
    expect(await runJiraIssuePush("priority-worker")).toBe(true);
    for (const [priorityId, expected] of [
      ["41", "high"],
      ["99", "high"],
    ]) {
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId: "jira-priority-" + priorityId,
          event: { ...receipt.event, issue: { id: "902" } },
        }),
      ).toBe(true);
      mockBoardScope();
      mockPriority(priorityId);
      expect(await runJiraIssueRefresh("priority-worker")).toBe(true);
      expect(await getTask(titleEdit.id)).toMatchObject({ priority: expected });
    }
    function mockAssignee(accountId: string | null) {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            security: null,
            summary: "Independent Jira edit",
            status: { id: "302" },
            assignee: accountId ? { accountId } : null,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    }
    // Keep the verified remote baseline for the local edit.
    await receiveJiraWebhook({
      ...receipt,
      deliveryId: "jira-assignee-baseline",
      event: { ...receipt.event, issue: { id: "902" } },
    });
    mockBoardScope();
    mockAssignee(null);
    expect(await runJiraIssueRefresh("assignee-worker")).toBe(true);
    await updateTaskAssignee({
      id: titleEdit.id,
      userId: author.id,
      currentUserId: author.id,
    });
    mockBoardScope();
    mockAssignee(null);
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/issue\/902\/assignee$/);
      expect(JSON.parse(options.body)).toEqual({ accountId: "jira-commenter" });
      return new Response(null, { status: 204 });
    });
    mockAssignee("jira-commenter");
    expect(await runJiraIssuePush("assignee-worker")).toBe(true);
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, otherAssignee.id));
    for (const [deliveryId, accountId, userId] of [
      ["unmapped", "jira-unknown", author.id],
      ["removed-member", "jira-other", author.id],
      ["explicit-clear", null, null],
      ["mapped", "jira-commenter", author.id],
    ] as const) {
      await receiveJiraWebhook({
        ...receipt,
        deliveryId: "jira-assignee-" + deliveryId,
        event: { ...receipt.event, issue: { id: "902" } },
      });
      mockBoardScope();
      mockAssignee(accountId);
      expect(await runJiraIssueRefresh("assignee-worker")).toBe(true);
      expect(await getTask(titleEdit.id)).toMatchObject({ userId });
    }
    await createLabel(
      "Kaneo only",
      "#64748b",
      titleEdit.id,
      scope.workspaceId,
      author.id,
    );
    expect(await runJiraIssuePush("label-worker")).toBe(false);
    function mockLabels(labels: string[]) {
      transport.mockResolvedValueOnce(
        Response.json({
          id: "902",
          fields: {
            security: null,
            summary: "Independent Jira edit",
            status: { id: "302" },
            labels,
          },
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({ issues: [{ id: "902" }] }),
      );
    }
    await receiveJiraWebhook({
      ...receipt,
      deliveryId: "jira-labels-baseline",
      event: { ...receipt.event, issue: { id: "902" } },
    });
    mockBoardScope();
    mockLabels(["jira-only", "kaneo-outdated"]);
    expect(await runJiraIssueRefresh("label-worker")).toBe(true);
    const outdated = (await getLabelsByTaskId(titleEdit.id)).find(
      ({ name }) => name === "outdated",
    );
    expect(outdated?.name).toBe("outdated");
    const renamed = await updateLabel(outdated!.id, "renamed", "#64748b");
    mockBoardScope();
    mockLabels(["jira-only", "kaneo-outdated"]);
    transport.mockImplementationOnce(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({
        update: {
          labels: [{ remove: "kaneo-outdated" }, { add: "kaneo-renamed" }],
        },
      });
      return new Response(null, { status: 204 });
    });
    mockLabels(["kaneo-renamed", "jira-only"]);
    expect(await runJiraIssuePush("label-worker")).toBe(true);
    expect(
      (await getLabelsByTaskId(titleEdit.id)).map(({ name }) => name).sort(),
    ).toEqual(["Kaneo only", "renamed"]);
    await unassignLabelFromTask(renamed.id, author.id);
    mockBoardScope();
    mockLabels(["jira-only", "kaneo-new-jira-label", "kaneo-renamed"]);
    expect(await runJiraIssuePush("label-worker")).toBe(true);
    expect(
      (await getLabelsByTaskId(titleEdit.id)).map(({ name }) => name).sort(),
    ).toEqual(["Kaneo only", "new-jira-label", "renamed"]);
    const newLocal = await createTask({
      projectId: project.id,
      userId: author.id,
      currentUserId: author.id,
      status: "planned",
      title: "New Kaneo task",
    });
    const firstKaneoComment = await createComment(
      newLocal.id,
      author.id,
      "From **Kaneo**",
    );
    expect(await runJiraCommentPush("comment-push-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "create_issue")),
    ).toMatchObject([
      {
        state: "pending",
        operationState: "prepared",
        payload: { taskId: newLocal.id },
      },
    ]);
    mockBoardScope();
    let createProperty: unknown;
    transport.mockImplementationOnce(async (_url, options) => {
      const [activity] = await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "create_issue"));
      expect(activity.operationState).toBe("in_flight");
      const [entry] = JSON.parse(options.body).issueUpdates;
      expect(entry.fields).toMatchObject({
        summary: "New Kaneo task",
        assignee: { accountId: "jira-commenter" },
      });
      createProperty = entry.properties[0].value;
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId: "active-create-echo",
          event: {
            ...receipt.event,
            issue: { id: "903" },
            webhookEvent: "jira:issue_created",
          },
        }),
      ).toBe(true);
      const requests = transport.mock.calls.length;
      expect(await runJiraIssueRefresh("echo-worker")).toBe(true);
      expect(transport.mock.calls).toHaveLength(requests);
      return Response.json({ issues: [{ id: "903" }], errors: [] });
    });
    transport.mockImplementationOnce(async () =>
      Response.json({ value: createProperty }),
    );
    expect(await runJiraIssueCreate("create-worker")).toBe(true);
    transport.mockResolvedValueOnce(
      Response.json({
        id: "903",
        fields: {
          summary: "New Kaneo task",
          assignee: { accountId: "jira-commenter" },
          status: { id: "301" },
          security: null,
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "903" }] }));
    expect(await runJiraCreatedIssueVerification("create-worker")).toBe(true);
    expect(
      await db
        .select()
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "903")),
    ).toMatchObject([{ taskId: newLocal.id, visibility: "ok" }]);
    mockBoardScope();
    mockCommentParent("903");
    let commentMarker: unknown;
    let commentStartedAt = 0;
    async function captureCommentPost(options: RequestInit) {
      expect(options.method).toBe("POST");
      const data = JSON.parse(options.body as string);
      expect(data.body.content[0].content[0].text).toMatch(
        /connected Jira account/,
      );
      commentMarker = data.properties[0].value;
      const [pending] = await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.operationState, "in_flight"));
      expect(pending.type).toBe("push_comment");
      commentStartedAt = Number(pending.payload.attemptedAt);
    }
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/issue\/903\/comment$/);
      await captureCommentPost(options);
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId: "comment-push-echo",
          event: {
            ...receipt.event,
            issue: { id: "903" },
            webhookEvent: "comment_created",
            comment: { id: "2001" },
          },
        }),
      ).toBe(true);
      expect(await runJiraCommentRefresh("comment-echo-worker")).toBe(false);
      return Response.json({ id: "2001" }, { status: 201 });
    });
    function mockCommentEvidence(id: string) {
      transport.mockImplementationOnce(async () =>
        Response.json({
          id,
          author: { accountId: "jira-account" },
          created: new Date(commentStartedAt).toISOString(),
        }),
      );
      transport.mockImplementationOnce(async () =>
        Response.json({ value: commentMarker }),
      );
    }
    mockCommentEvidence("2001");
    expect(await runJiraCommentPush("comment-push-worker")).toBe(true);
    expect(await runJiraCommentCreateRecovery("comment-recovery-worker")).toBe(
      true,
    );
    mockCommentParent("903");
    transport.mockResolvedValueOnce(
      Response.json({ ...remoteComment, id: "2001" }),
    );
    expect(await runJiraCommentRefresh("comment-echo-worker")).toBe(true);
    expect(await getComments(newLocal.id)).toMatchObject([
      { id: firstKaneoComment.id, content: "From **Kaneo**" },
    ]);

    const secondKaneoComment = await createComment(
      newLocal.id,
      author.id,
      "Recover this comment",
    );
    mockBoardScope();
    mockCommentParent("903");
    transport.mockImplementationOnce(async (_url, options) => {
      await captureCommentPost(options);
      return new Response(null, { status: 502 });
    });
    expect(await runJiraCommentPush("comment-push-worker")).toBe(true);
    expect(await runJiraCommentPush("comment-push-worker")).toBe(false);
    mockCommentParent("903");
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("orderBy")).toBe("-created");
      return Response.json({ startAt: 0, total: 0, comments: [] });
    });
    expect(await runJiraCommentCreateRecovery("comment-recovery-worker")).toBe(
      true,
    );
    const getReviews = async () => {
      const result = await repairApp.request(reviewsPath);
      expect(result.status).toBe(200);
      return (await result.json()).reviews as {
        id: string;
        candidateKind: string | null;
      }[];
    };
    expect(
      (
        await repairApp.request(reviewsPath, {
          headers: { "x-test-user": "outside-workspace" },
        })
      ).status,
    ).toBe(404);
    const commentReview = (await getReviews()).find(
      ({ candidateKind }) => candidateKind === "comment",
    )!;
    expect(
      (await queueReview(commentReview.id, "2002", "outside-workspace")).status,
    ).toBe(404);
    expect((await queueReview(commentReview.id, "2002")).status).toBe(202);
    expect((await queueReview(commentReview.id, "2002")).status).toBe(202);
    expect((await queueReview(commentReview.id, "2003")).status).toBe(409);
    expect(await getReviews()).toContainEqual(
      expect.objectContaining({
        id: commentReview.id,
        verification: "pending",
      }),
    );
    mockBoardScope();
    mockCommentParent("903");
    mockCommentEvidence("2002");
    expect(await runJiraCommentCreateRecovery("comment-recovery-worker")).toBe(
      true,
    );
    expect(await runJiraCommentCreateRecovery("comment-recovery-worker")).toBe(
      false,
    );
    expect(await getReviews()).not.toContainEqual(
      expect.objectContaining({ id: commentReview.id }),
    );
    expect(
      await db
        .select()
        .from(schema.jiraCommentLinkTable)
        .where(
          eq(schema.jiraCommentLinkTable.commentId, secondKaneoComment.id),
        ),
    ).toMatchObject([{ jiraCommentId: "2002", origin: "kaneo" }]);
    await deleteComment(author.id, secondKaneoComment.id);
    expect(
      await db
        .select()
        .from(schema.jiraCommentLinkTable)
        .where(
          eq(schema.jiraCommentLinkTable.commentId, secondKaneoComment.id),
        ),
    ).toMatchObject([
      { jiraCommentId: "2002", tombstonedAt: expect.any(Date) },
    ]);
    expect(await runJiraIssueCreate("create-worker")).toBe(false);
    expect(await runJiraIssueCreateRecovery("recovery-worker")).toBe(true);
    const recoveringTask = await createTask({
      projectId: project.id,
      currentUserId: author.id,
      status: "planned",
      title: "Ambiguous create",
    });
    mockBoardScope();
    let lostCreateProperty: unknown;
    let attemptedAt = 0;
    transport.mockImplementationOnce(async (_url, options) => {
      lostCreateProperty = JSON.parse(options.body).issueUpdates[0]
        .properties[0].value;
      const records = await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "create_issue"));
      const original = records.find(
        (record) => record.payload.taskId === recoveringTask.id,
      );
      expect(original).toMatchObject({
        operationState: "in_flight",
        payload: { creatorId: "jira-account" },
      });
      attemptedAt = Number(original?.payload.attemptedAt);
      return new Response(null, { status: 502 });
    });
    expect(await runJiraIssueCreate("create-worker")).toBe(true);
    expect(await runJiraIssueCreate("create-worker")).toBe(false);
    async function observeCreateCandidate(issueId: string, creator: string) {
      expect(
        await receiveJiraWebhook({
          ...receipt,
          deliveryId: "recovery-" + issueId,
          event: {
            ...receipt.event,
            issue: { id: issueId },
            webhookEvent: "jira:issue_created",
          },
        }),
      ).toBe(true);
      mockIssueEvidence(issueId, creator);
      expect(await runJiraIssueCreateRecovery("recovery-worker")).toBe(true);
    }
    function mockIssueEvidence(issueId: string, creator: string) {
      transport.mockResolvedValueOnce(
        Response.json({ value: lostCreateProperty }),
      );
      transport.mockResolvedValueOnce(
        Response.json({
          id: issueId,
          fields: {
            created: new Date(attemptedAt).toISOString(),
            creator: { accountId: creator },
            project: { id: "10000" },
            security: null,
          },
        }),
      );
    }
    await observeCreateCandidate("905", "unrelated-jira-account");
    expect(await runJiraCreatedIssueVerification("create-worker")).toBe(false);
    const issueReview = (await getReviews()).find(
      ({ candidateKind }) => candidateKind === "issue",
    )!;
    expect((await queueReview(issueReview.id, "904")).status).toBe(202);
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({ id: "904", fields: { security: null } }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [] }));
    expect(await runJiraIssueCreateRecovery("recovery-worker")).toBe(true);
    expect(await getReviews()).toContainEqual(
      expect.objectContaining({ id: issueReview.id, verification: "failed" }),
    );
    expect(await runJiraCreatedIssueVerification("create-worker")).toBe(false);
    expect((await queueReview(issueReview.id, "904")).status).toBe(202);
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({ id: "904", fields: { security: null } }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "904" }] }));
    mockIssueEvidence("904", "jira-account");
    expect(await runJiraIssueCreateRecovery("recovery-worker")).toBe(true);
    expect(await getReviews()).not.toContainEqual(
      expect.objectContaining({ id: issueReview.id }),
    );
    expect(
      await db
        .select({ metadata: schema.adminAuditLogTable.metadata })
        .from(schema.adminAuditLogTable)
        .where(
          eq(
            schema.adminAuditLogTable.action,
            "jira.candidate_verification_requested",
          ),
        ),
    ).toMatchObject(
      expect.arrayContaining([
        {
          metadata: expect.objectContaining({
            jobId: commentReview.id,
            candidateId: "2002",
          }),
        },
        {
          metadata: expect.objectContaining({
            jobId: issueReview.id,
            candidateId: "904",
          }),
        },
      ]),
    );
    transport.mockResolvedValueOnce(
      Response.json({
        id: "904",
        fields: {
          summary: "Ambiguous create",
          status: { id: "301" },
          security: null,
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "904" }] }));
    expect(await runJiraCreatedIssueVerification("create-worker")).toBe(true);
    expect(
      await db
        .select()
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "904")),
    ).toMatchObject([{ taskId: recoveringTask.id, visibility: "ok" }]);
    expect(await runJiraIssueCreate("create-worker")).toBe(false);
    await updateTaskTitle({ ...titleEdit, title: "Unconfirmed edit" });
    mockBoardScope();
    mockRemoteTitle("Independent Jira edit");
    transport.mockResolvedValueOnce(new Response(null, { status: 502 }));
    mockRemoteTitle("Independent Jira edit");
    expect(await runJiraIssuePush("push-worker")).toBe(true);
    await updateTaskTitle({
      ...titleEdit,
      title: "Edit after uncertain write",
    });
    expect(await runJiraIssuePush("push-worker")).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.operationState, "outcome_unknown")),
    ).toMatchObject([
      { type: "push_issue", operationState: "outcome_unknown" },
    ]);
    const reviewDecision = (
      jobId: string,
      json: Record<string, unknown>,
      actorId = author.id,
    ) =>
      repairApp.request(reviewsPath + "/" + jobId + "/decision", {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": actorId },
        body: JSON.stringify(json),
      });
    const retryTask = await createTask({
      projectId: project.id,
      currentUserId: author.id,
      status: "planned",
      title: "Retryable task",
    });
    mockBoardScope();
    transport.mockImplementationOnce(async (_url, options) => {
      lostCreateProperty = JSON.parse(options.body).issueUpdates[0]
        .properties[0].value;
      return new Response(null, { status: 502 });
    });
    expect(await runJiraIssueCreate("create-worker")).toBe(true);
    const retryReview = (await getReviews()).find(
      ({ candidateKind }) => candidateKind === "issue",
    )!;
    const [beforeRetry] = await db
      .select()
      .from(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.id, retryReview.id));
    attemptedAt = Number(beforeRetry!.payload.attemptedAt);
    expect(
      (await reviewDecision(retryReview.id, { action: "retry" })).status,
    ).toBe(400);
    const retryDecision = { action: "retry", acknowledgeDuplicateRisk: true };
    expect(
      (await reviewDecision(retryReview.id, retryDecision, "outside-workspace"))
        .status,
    ).toBe(404);
    const approvals = await Promise.all([
      reviewDecision(retryReview.id, retryDecision),
      reviewDecision(retryReview.id, retryDecision),
    ]);
    expect(approvals.map(({ status }) => status).sort()).toEqual([200, 409]);
    mockBoardScope();
    let replacementProperty: unknown;
    transport.mockImplementationOnce(async (_url, options) => {
      replacementProperty = JSON.parse(options.body).issueUpdates[0]
        .properties[0].value;
      return Response.json({
        issues: [],
        errors: [{ failedElementNumber: 0 }],
      });
    });
    expect(await runJiraIssueCreate("create-worker")).toBe(true);
    expect(replacementProperty).not.toEqual(lostCreateProperty);
    const createdJobs = (
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.type, "create_issue"))
    ).filter(({ payload }) => payload.taskId === retryTask.id);
    const retryJob = createdJobs.find(({ id }) => id !== retryReview.id)!;
    expect(retryJob).toMatchObject({
      state: "needs_review",
      payload: { reviewRetryOf: retryReview.id },
    });
    expect((await reviewDecision(retryJob.id, retryDecision)).status).toBe(409);
    expect(
      (await reviewDecision(retryJob.id, { action: "discard" })).status,
    ).toBe(200);

    await db
      .update(schema.jiraJobTable)
      .set({ runAt: new Date(Date.now() + 60_000) })
      .where(
        and(
          eq(schema.jiraJobTable.type, "refresh_issue"),
          eq(schema.jiraJobTable.state, "pending"),
        ),
      );
    await receiveJiraWebhook({
      ...receipt,
      deliveryId: "retired-create-succeeded",
      event: {
        ...receipt.event,
        issue: { id: "911" },
        webhookEvent: "jira:issue_created",
      },
    });
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({
        id: "911",
        fields: {
          summary: "Late Jira issue",
          security: null,
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "911" }] }));
    mockIssueEvidence("911", "jira-account");
    expect(await runJiraIssueRefresh("late-create-worker")).toBe(true);
    expect(
      await db
        .select()
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.jiraIssueId, "911")),
    ).toEqual([]);
    expect(await getReviews()).toContainEqual(
      expect.objectContaining({
        id: retryReview.id,
        reason: "late_create_detected",
        canRetry: false,
      }),
    );
    expect(
      (await reviewDecision(retryReview.id, { action: "discard" })).status,
    ).toBe(200);

    await receiveJiraWebhook({
      ...receipt,
      deliveryId: "retired-create-succeeded-again",
      event: {
        ...receipt.event,
        issue: { id: "911" },
        webhookEvent: "jira:issue_updated",
      },
    });
    const beforeKnownRead = transport.mock.calls.length;
    mockBoardScope();
    transport.mockResolvedValueOnce(
      Response.json({
        id: "911",
        fields: {
          summary: "Late Jira issue",
          security: null,
          status: { id: "301" },
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "911" }] }));
    expect(await runJiraIssueRefresh("late-create-worker")).toBe(true);
    expect(transport.mock.calls).toHaveLength(beforeKnownRead + 5);
    expect(await getReviews()).not.toContainEqual(
      expect.objectContaining({ id: retryReview.id }),
    );
    const discardedComment = await createComment(
      newLocal.id,
      author.id,
      "Discard this sync request",
    );
    mockBoardScope();
    mockCommentParent("903");
    transport.mockImplementationOnce(async (_url, options) => {
      await captureCommentPost(options);
      return new Response(null, { status: 502 });
    });
    expect(await runJiraCommentPush("comment-push-worker")).toBe(true);
    const discardReview = (await getReviews()).find(
      ({ candidateKind }) => candidateKind === "comment",
    )!;
    expect(
      (await reviewDecision(discardReview.id, { action: "discard" })).status,
    ).toBe(200);
    await db
      .update(schema.jiraJobTable)
      .set({ runAt: new Date(Date.now() + 60_000) })
      .where(
        and(
          eq(schema.jiraJobTable.type, "refresh_comment"),
          eq(schema.jiraJobTable.state, "pending"),
        ),
      );
    await receiveJiraWebhook({
      ...receipt,
      deliveryId: "retired-comment-succeeded",
      event: {
        ...receipt.event,
        issue: { id: "903" },
        comment: { id: "2111" },
        webhookEvent: "comment_created",
      },
    });
    mockCommentParent("903");
    transport.mockResolvedValueOnce(
      Response.json({ ...remoteComment, id: "2111" }),
    );
    mockCommentEvidence("2111");
    expect(await runJiraCommentRefresh("late-comment-worker")).toBe(true);
    expect(
      await db
        .select()
        .from(schema.jiraCommentLinkTable)
        .where(eq(schema.jiraCommentLinkTable.jiraCommentId, "2111")),
    ).toEqual([]);
    expect(await getComments(newLocal.id)).toContainEqual(
      expect.objectContaining({ id: discardedComment.id }),
    );

    const [batchReview] = await db
      .insert(schema.jiraJobTable)
      .values({
        projectSyncId: created.id,
        generation: 1,
        type: "bootstrap_export",
        aggregateKey: JSON.stringify(["bootstrap", created.id]),
        state: "needs_review",
        operationState: "outcome_unknown",
        payload: {
          taskIds: [retryTask.id, recoveringTask.id, titleEdit.id],
          outcomes: [
            {
              taskId: recoveringTask.id,
              state: "confirmed",
              jiraIssueId: "904",
            },
            { taskId: retryTask.id, state: "unknown" },
            { taskId: titleEdit.id, state: "unknown" },
          ],
        },
      })
      .returning({ id: schema.jiraJobTable.id });
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ state: "bootstrapping" })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    expect(
      (
        await reviewDecision(batchReview!.id, {
          ...retryDecision,
          taskId: recoveringTask.id,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await reviewDecision(batchReview!.id, {
          ...retryDecision,
          taskId: retryTask.id,
        })
      ).status,
    ).toBe(200);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(
          and(
            eq(schema.jiraJobTable.type, "bootstrap_export"),
            eq(schema.jiraJobTable.state, "pending"),
          ),
        ),
    ).toMatchObject([
      { payload: { taskIds: [retryTask.id], reviewRetryOf: batchReview!.id } },
    ]);
    expect(await getReviews()).toContainEqual(
      expect.objectContaining({ id: batchReview!.id, taskIds: [titleEdit.id] }),
    );
    mockBoardScope();
    let resentBatch: unknown;
    transport.mockImplementationOnce(async (_url, options) => {
      resentBatch = JSON.parse(options.body).issueUpdates.map(
        (entry: { fields: { summary: string } }) => entry.fields.summary,
      );
      return Response.json({
        issues: [],
        errors: [{ failedElementNumber: 0 }],
      });
    });
    expect(await runJiraBootstrapExport("review-batch-worker")).toBe(true);
    expect(resentBatch).toEqual(["Retryable task"]);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ state: "active" })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));

    const expiresSoon = new Date(Date.now() + 60_000);
    const expiresLater = new Date(Date.now() + 29 * 24 * 60 * 60 * 1000);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ webhookExpiresAt: expiresSoon })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    await Promise.all([
      scheduleJiraWebhookRenewals(),
      scheduleJiraWebhookRenewals(),
    ]);
    const renewals = await db
      .select()
      .from(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.type, "renew_webhook"));
    expect(renewals).toMatchObject([
      { state: "pending", payload: { webhookId: "55" } },
    ]);
    const listRegistration = (expiry: Date) =>
      Response.json({
        startAt: 0,
        isLast: true,
        values: [
          {
            id: 55,
            expirationDate: expiry.toISOString(),
            url:
              "https://api.kaneo.example/api/jira/webhooks/" +
              created.id +
              "/" +
              receipt.binding,
            events: [
              "jira:issue_created",
              "jira:issue_updated",
              "jira:issue_deleted",
              "comment_created",
              "comment_updated",
              "comment_deleted",
            ],
          },
        ],
      });
    transport.mockResolvedValueOnce(listRegistration(expiresSoon));
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/webhook\/refresh$/);
      expect(options.method).toBe("PUT");
      expect(JSON.parse(options.body)).toEqual({ webhookIds: [55] });
      return Response.json({ expirationDate: expiresLater.toISOString() });
    });
    transport.mockResolvedValueOnce(listRegistration(expiresLater));
    expect(await runJiraWebhookRenewal("renew-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      lastWebhookAt: expect.any(Date),
      webhookExpiresAt: expiresLater,
      webhookDegraded: false,
    });
    await scheduleJiraWebhookRenewals();
    expect(await runJiraWebhookRenewal("renew-worker")).toBe(false);
    const expired = new Date(0);
    await db
      .update(schema.jiraProjectSyncTable)
      .set({ webhookExpiresAt: expired })
      .where(eq(schema.jiraProjectSyncTable.id, created.id));
    await scheduleJiraWebhookRenewals();
    transport.mockResolvedValueOnce(
      Response.json({ startAt: 0, isLast: true, values: [] }),
    );
    expect(await runJiraWebhookRenewal("renew-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      webhookExpiresAt: expired,
      webhookDegraded: true,
    });
    expect(await runJiraWebhookRenewal("renew-worker")).toBe(false);
    const pausePath = "/" + project.id + "/pairing/" + created.id + "/pause";
    const deniedPause = await repairApp.request(pausePath, {
      method: "POST",
      headers: { "x-test-user": "outside-workspace" },
    });
    expect(deniedPause.status).toBe(404);
    const quarantine = vi.fn();
    subscribeToEvent("jira.project_quarantined", quarantine);
    await db.insert(schema.jiraJobTable).values({
      projectSyncId: created.id,
      generation: 1,
      type: "pause_fence_test",
      aggregateKey: "pause-test",
      operationState: "prepared",
    });
    const activeAtPause = await claimJiraJob("pause-fence-worker", [
      "pause_fence_test",
    ]);
    expect(activeAtPause).toBeTruthy();
    expect(await beginJiraWrite(activeAtPause!)).toBe(true);
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/webhook$/);
      expect(options.method).toBe("DELETE");
      expect(JSON.parse(options.body)).toEqual({ webhookIds: [55] });
      return new Response(null, { status: 502 });
    });
    const paused = await repairApp.request(pausePath, { method: "POST" });
    expect(paused.status).toBe(200);
    expect(await paused.json()).toEqual({ webhookCleanupPending: true });
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "paused",
      visibilityGate: "quarantined",
      webhookCleanupPending: true,
    });
    expect(quarantine).toHaveBeenCalledWith({ projectId: project.id });
    await expect(getTask(recoveringTask.id)).rejects.toHaveProperty(
      "status",
      404,
    );
    expect(
      await receiveJiraWebhook({
        ...receipt,
        deliveryId: "ignored-after-pause",
      }),
    ).toBe(false);
    expect(await db.select().from(schema.projectIssueProviderTable)).toEqual([
      { projectId: project.id, provider: "jira" },
    ]);
    expect(await claimJiraJob("pause-fence-worker", ["push_issue"])).toBeNull();
    expect(await settleJiraJob(activeAtPause!, { state: "done" })).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.id, activeAtPause!.id)),
    ).toMatchObject([
      {
        generation: 2,
        state: "needs_review",
        operationState: "outcome_unknown",
        claimedBy: null,
      },
    ]);
    const makeCleanupRunnable = () =>
      db
        .update(schema.jiraJobTable)
        .set({ runAt: new Date(0) })
        .where(eq(schema.jiraJobTable.type, "cleanup_webhook"));
    await makeCleanupRunnable();
    transport.mockResolvedValueOnce(new Response(null, { status: 502 }));
    expect(await runJiraWebhookCleanup("cleanup-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      webhookCleanupPending: true,
    });
    const approvePath =
      "/" + project.id + "/pairing/" + created.id + "/approve";
    const approveResume = (body: Record<string, unknown>) =>
      repairApp.request(approvePath, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const audiences = {
      jiraAudienceApproved: true,
      kaneoAudienceApproved: true,
    };
    expect(
      (await approveResume({ ...audiences, scopeHash: preview.scopeHash }))
        .status,
    ).toBe(409);
    await makeCleanupRunnable();
    transport.mockResolvedValueOnce(new Response(null, { status: 202 }));
    expect(await runJiraWebhookCleanup("cleanup-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      webhookCleanupPending: false,
    });

    const updatedJql =
      "project = SCRUM AND status is not EMPTY ORDER BY Rank ASC";
    transport.mockResolvedValueOnce(
      Response.json({
        isLast: true,
        issues: [
          {
            id: "904",
            key: "SCRUM-904",
            fields: { security: null, summary: "Previously linked" },
          },
        ],
      }),
    );
    mockBoardScope(updatedJql);
    mockCreatePriorities();
    const resumePreview = await repairApp.request(
      "/" + project.id + "/pairing/" + created.id + "/preview",
    );
    expect(resumePreview.status).toBe(200);
    const newScope = await resumePreview.json();
    expect(newScope.scopeHash).not.toBe(preview.scopeHash);
    expect(newScope).toMatchObject({
      savedStatusMapping: { "301": todoColumn.id, "302": doneColumn.id },
    });
    expect(
      (
        await approveResume({
          jiraAudienceApproved: true,
          scopeHash: newScope.scopeHash,
        })
      ).status,
    ).toBe(400);
    mockBoardScope(updatedJql);
    expect(
      (await approveResume({ ...audiences, scopeHash: preview.scopeHash }))
        .status,
    ).toBe(409);
    mockBoardScope(updatedJql);
    expect(
      (
        await approveResume({
          ...audiences,
          scopeHash: newScope.scopeHash,
          statusMapping: newScope.savedStatusMapping,
        })
      ).status,
    ).toBe(202);
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "bootstrapping",
      visibilityGate: "quarantined",
    });
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(
          and(
            eq(schema.jiraJobTable.generation, 3),
            eq(schema.jiraJobTable.type, "push_issue"),
            eq(schema.jiraJobTable.operationState, "outcome_unknown"),
          ),
        ),
    ).toMatchObject([{ state: "needs_review" }]);
    expect(await claimJiraJob("resume-worker", ["push_issue"])).toBeNull();

    const newBinding = jiraWebhookBinding("callback-secret", created.id, 3);
    const webhookOrigin = "https://api.kaneo.example";
    let issuedWebhookUrl = "";
    const registrationEvents = [
      "jira:issue_created",
      "jira:issue_updated",
      "jira:issue_deleted",
      "comment_created",
      "comment_updated",
      "comment_deleted",
    ];
    mockBoardScope(updatedJql);
    transport.mockImplementationOnce(async (_url, options) => {
      expect(options.method).toBe("POST");
      issuedWebhookUrl = JSON.parse(options.body).url;
      expect(issuedWebhookUrl).toBe(
        webhookOrigin + "/api/jira/webhooks/" + created.id + "/" + newBinding,
      );
      return new Response(null, { status: 502 });
    });
    expect(await runJiraWebhookRegistration("resume-worker")).toBe(true);
    const [lostRegistration] = await db
      .select()
      .from(schema.jiraJobTable)
      .where(
        and(
          eq(schema.jiraJobTable.type, "register_webhook"),
          eq(schema.jiraJobTable.generation, 3),
        ),
      );
    expect(lostRegistration).toMatchObject({
      state: "needs_review",
      operationState: "outcome_unknown",
      payload: {
        callbackHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        webhookGeneration: 3,
      },
    });
    expect(JSON.stringify(lostRegistration!.payload)).not.toContain(newBinding);
    expect(await runJiraWebhookRegistration("resume-worker")).toBe(false);
    await expect(
      receiveJiraWebhook({
        ...receipt,
        binding: newBinding,
        deliveryId: "resume-ack-lost",
        event: { ...receipt.event, matchedWebhookIds: [56] },
      }),
    ).rejects.toHaveProperty("status", 503);
    const makeRecoveryRunnable = () =>
      db
        .update(schema.jiraJobTable)
        .set({ runAt: new Date(0) })
        .where(
          and(
            eq(schema.jiraJobTable.type, "recover_webhook_registration"),
            eq(schema.jiraJobTable.state, "pending"),
          ),
        );
    await makeRecoveryRunnable();
    const beforeThrottle = Date.now();
    transport.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
    );
    expect(
      await runJiraWebhookRegistrationRecovery("registration-recovery-worker"),
    ).toBe(true);
    const [throttled] = await db
      .select({ runAt: schema.jiraJobTable.runAt })
      .from(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.type, "recover_webhook_registration"));
    expect(throttled!.runAt.getTime()).toBeGreaterThanOrEqual(
      beforeThrottle + 120_000,
    );
    await makeRecoveryRunnable();
    const recoveredExpiry = new Date(Date.now() + 28 * 24 * 60 * 60 * 1000);
    const registeredMetadata = {
      id: 56,
      url: issuedWebhookUrl,
      expirationDate: recoveredExpiry.toISOString(),
      events: registrationEvents,
      jqlFilter: "project IN (10000)",
    };
    transport.mockResolvedValueOnce(
      Response.json({
        startAt: 0,
        isLast: true,
        values: [
          { ...registeredMetadata, id: 123, url: issuedWebhookUrl + "-other" },
        ],
      }),
    );
    expect(
      await runJiraWebhookRegistrationRecovery("registration-recovery-worker"),
    ).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      webhookExpiresAt: null,
      webhookDegraded: true,
    });
    await makeRecoveryRunnable();
    transport.mockResolvedValueOnce(
      Response.json({
        startAt: 0,
        isLast: false,
        values: [
          { ...registeredMetadata, id: 123, url: issuedWebhookUrl + "-other" },
        ],
      }),
    );
    transport.mockImplementationOnce(async (url) => {
      expect(new URL(url).searchParams.get("startAt")).toBe("1");
      return Response.json({
        startAt: 1,
        isLast: true,
        values: [registeredMetadata],
      });
    });
    mockBoardScope(updatedJql);
    expect(
      await runJiraWebhookRegistrationRecovery("registration-recovery-worker"),
    ).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      webhookExpiresAt: recoveredExpiry,
      webhookDegraded: false,
    });
    expect(await runJiraBootstrapActivation("resume-worker")).toBe(false);
    expect(
      await receiveJiraWebhook({
        ...receipt,
        deliveryId: "old-binding-after-resume",
        event: { ...receipt.event, matchedWebhookIds: [56] },
      }),
    ).toBe(false);
    expect(
      await receiveJiraWebhook({
        ...receipt,
        binding: newBinding,
        deliveryId: "first-delivery-after-resume",
        event: {
          ...receipt.event,
          matchedWebhookIds: [56],
          issue: { id: "904" },
        },
      }),
    ).toBe(true);
    await expect(getTask(recoveringTask.id)).rejects.toHaveProperty(
      "status",
      404,
    );
    mockBoardScope(updatedJql);
    expect(await runJiraBootstrapActivation("resume-worker")).toBe(true);
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "active",
      repairState: "pending",
    });
    await expect(getTask(recoveringTask.id)).rejects.toHaveProperty(
      "status",
      404,
    );
    const [lateIntent] = await db
      .insert(schema.jiraJobTable)
      .values({
        generation: 2,
        projectSyncId: created.id,
        type: "create_issue",
        aggregateKey: "late-local-intent",
        operationState: "prepared",
        payload: { taskId: recoveringTask.id },
      })
      .returning({ id: schema.jiraJobTable.id });
    await adoptLateJiraResumeIntents();
    const adopted = await claimJiraJob("resume-worker", ["create_issue"]);
    expect(adopted).toMatchObject({ id: lateIntent!.id, generation: 3 });
    expect(await settleJiraJob(adopted!, { state: "done" })).toBe(true);
    mockBoardScope(updatedJql);
    transport.mockResolvedValueOnce(
      Response.json({
        id: "904",
        fields: {
          summary: "Revalidated Jira title",
          status: { id: "301" },
          security: null,
        },
      }),
    );
    transport.mockResolvedValueOnce(Response.json({ issues: [{ id: "904" }] }));
    expect(await runJiraIssueRefresh("resume-worker")).toBe(true);
    expect(await getTask(recoveringTask.id)).toMatchObject({
      title: "Revalidated Jira title",
    });
    expect(
      await receiveJiraWebhook({
        ...receipt,
        binding: newBinding,
        deliveryId: "expanded-board-scope",
        event: {
          ...receipt.event,
          matchedWebhookIds: [56],
          issue: { id: "904" },
        },
      }),
    ).toBe(true);
    const beforeScopeCheck = transport.mock.calls.length;
    mockBoardScope("project IN (SCRUM, OTHER)");
    expect(await runJiraIssueRefresh("scope-check-worker")).toBe(true);
    expect(transport.mock.calls).toHaveLength(beforeScopeCheck + 3);
    expect(await getJiraPairing(project.id)).toMatchObject({
      state: "paused",
      visibilityGate: "quarantined",
    });
    await expect(getTask(recoveringTask.id)).rejects.toHaveProperty(
      "status",
      404,
    );
    transport.mockResolvedValueOnce(new Response(null, { status: 502 }));
    expect(await disconnectJiraPairing(project.id, created.id)).toEqual({
      webhookCleanupPending: true,
    });
    expect(await getJiraPairing(project.id)).toBeNull();
    expect(await db.select().from(schema.projectIssueProviderTable)).toEqual(
      [],
    );
    await db
      .insert(schema.projectIssueProviderTable)
      .values({ projectId: project.id, provider: "github" });
    await makeCleanupRunnable();
    transport.mockResolvedValueOnce(new Response(null, { status: 202 }));
    expect(await runJiraWebhookCleanup("cleanup-worker")).toBe(true);
    expect(await disconnectJiraPairing(project.id, created.id)).toEqual({
      webhookCleanupPending: false,
    });
    expect(await db.select().from(schema.jiraProjectSyncTable)).toMatchObject([
      {
        id: created.id,
        state: "disconnected",
        generation: 4,
        webhookGeneration: 4,
        webhookId: null,
      },
    ]);
    expect(await db.select().from(schema.projectIssueProviderTable)).toEqual([
      { projectId: project.id, provider: "github" },
    ]);
    function mockPairDestination(boardId = 1, jiraProjectId = "10000") {
      transport.mockResolvedValueOnce(Response.json({ id: boardId }));
      transport.mockResolvedValueOnce(
        Response.json({
          isLast: true,
          values: [{ id: jiraProjectId, name: "Sandbox" }],
        }),
      );
      transport.mockResolvedValueOnce(
        Response.json({
          issueTypes: [{ id: "10001", name: "Task", subtask: false }],
        }),
      );
    }
    mockPairDestination();
    await expect(createJiraPairing(pairing)).rejects.toHaveProperty(
      "status",
      409,
    );
    await db
      .delete(schema.projectIssueProviderTable)
      .where(eq(schema.projectIssueProviderTable.projectId, project.id));

    // A pre-upgrade attempt has no recorded destination until the historic pairing changes it.
    await db
      .update(schema.jiraJobTable)
      .set({
        payload: sql`${schema.jiraJobTable.payload} - 'jiraProjectId'`,
      })
      .where(eq(schema.jiraJobTable.id, retryReview.id));
    const priorIssueLinks = await db
      .select({
        id: schema.jiraIssueLinkTable.id,
        jiraIssueId: schema.jiraIssueLinkTable.jiraIssueId,
        taskId: schema.jiraIssueLinkTable.taskId,
      })
      .from(schema.jiraIssueLinkTable)
      .where(eq(schema.jiraIssueLinkTable.projectSyncId, created.id))
      .orderBy(schema.jiraIssueLinkTable.id);
    mockPairDestination(1, "10010");
    const reconnected = await repairApp.request("/" + project.id + "/pairing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        connectionId: row.id,
        jiraBoardId: "1",
        jiraProjectId: "10010",
        issueTypeId: "10001",
      }),
    });
    expect(reconnected.status).toBe(201);
    expect(await reconnected.json()).toMatchObject({
      id: created.id,
      jiraProjectId: "10010",
      state: "paused",
      visibilityGate: "quarantined",
    });
    expect(
      await db
        .select({
          id: schema.jiraIssueLinkTable.id,
          jiraIssueId: schema.jiraIssueLinkTable.jiraIssueId,
          taskId: schema.jiraIssueLinkTable.taskId,
        })
        .from(schema.jiraIssueLinkTable)
        .where(eq(schema.jiraIssueLinkTable.projectSyncId, created.id))
        .orderBy(schema.jiraIssueLinkTable.id),
    ).toEqual(priorIssueLinks);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(eq(schema.jiraJobTable.id, retryReview.id)),
    ).toMatchObject([{ payload: { jiraProjectId: "10000" } }]);
    mockIssueEvidence("915", "jira-account");
    expect(
      await readRetiredIssueCreate({
        cloudId,
        issueId: "915",
        accessToken: "test-access-token",
      }),
    ).toBe(retryReview.id);
    await expect(getTask(recoveringTask.id)).rejects.toHaveProperty(
      "status",
      404,
    );
    expect(await claimJiraJob("reconnect-worker", ["push_issue"])).toBeNull();
    expect(
      await db
        .select()
        .from(schema.adminAuditLogTable)
        .where(
          eq(schema.adminAuditLogTable.action, "jira.pairing_reconnected"),
        ),
    ).toMatchObject([
      {
        actorUserId: author.id,
        targetId: project.id,
        metadata: { pairingId: created.id },
      },
    ]);
    await disconnectJiraPairing(project.id, created.id);

    // An intervening reservation on either board prevents reusing the previous pair.
    const secondPair = { ...pairing, projectId: second.id };
    mockPairDestination();
    const interveningBoard = await createJiraPairing(secondPair);
    await db
      .update(schema.jiraJobTable)
      .set({
        state: "needs_review",
        operationState: "outcome_unknown",
        payload: sql`${schema.jiraJobTable.payload} - 'reviewDecisions'`,
      })
      .where(eq(schema.jiraJobTable.id, retryReview.id));
    expect(
      await unresolvedCreateMayOwnIssue(
        db,
        interveningBoard.id,
        cloudId,
        "916",
      ),
    ).toBe(false);
    mockIssueEvidence("916", "jira-account");
    expect(
      await readRetiredIssueCreate({
        cloudId,
        issueId: "916",
        accessToken: "test-access-token",
      }),
    ).toBe(retryReview.id);
    await disconnectJiraPairing(second.id, interveningBoard.id);
    mockPairDestination();
    await expect(createJiraPairing(pairing)).rejects.toMatchObject({
      status: 409,
      message: "The Jira pairing history could not be reused",
    });
    mockPairDestination(2);
    const interveningProject = await createJiraPairing({
      ...secondPair,
      jiraBoardId: "2",
    });
    await disconnectJiraPairing(second.id, interveningProject.id);
    mockPairDestination();
    await expect(createJiraPairing(secondPair)).rejects.toMatchObject({
      status: 409,
      message: "The Jira pairing history could not be reused",
    });
    expect(await db.select().from(schema.projectIssueProviderTable)).toEqual(
      [],
    );
    mockPairDestination(3);
    const interruptedPair = await createJiraPairing({
      ...secondPair,
      jiraBoardId: "3",
    });
    mockBoardScope(undefined, 3);
    const interruptionScope = (
      await readJiraBoardScope(
        { ...interruptedPair, cloudId },
        "test-access-token",
      )
    ).hash;
    mockBoardScope(undefined, 3);
    await approveJiraBootstrap({
      projectId: second.id,
      pairingId: interruptedPair.id,
      approvedBy: author.id,
      scopeHash: interruptionScope,
    });
    mockBoardScope(undefined, 3);
    let obsoleteUrl = "";
    transport.mockImplementationOnce(async (_url, options) => {
      obsoleteUrl = JSON.parse(options.body).url;
      expect(
        await disconnectJiraPairing(second.id, interruptedPair.id),
      ).toEqual({ webhookCleanupPending: false });
      return Response.json({
        webhookRegistrationResult: [{ createdWebhookId: 57 }],
      });
    });
    expect(await runJiraWebhookRegistration("interrupted-worker")).toBe(true);
    await db
      .update(schema.jiraJobTable)
      .set({ claimExpires: new Date(0) })
      .where(
        and(
          eq(schema.jiraJobTable.projectSyncId, interruptedPair.id),
          eq(schema.jiraJobTable.type, "register_webhook"),
        ),
      );
    await recoverExpiredJiraJobs();
    await makeRecoveryRunnable();
    vi.stubEnv("JIRA_WEBHOOK_SECRET", "rotated-callback-secret");
    transport.mockResolvedValueOnce(
      Response.json({
        startAt: 0,
        isLast: true,
        values: [
          { ...registeredMetadata, id: 57, url: obsoleteUrl },
          { ...registeredMetadata, id: 58, url: obsoleteUrl + "-other" },
        ],
      }),
    );
    transport.mockImplementationOnce(async (url, options) => {
      expect(new URL(url).pathname).toMatch(/\/webhook$/);
      expect(options.method).toBe("DELETE");
      expect(JSON.parse(options.body)).toEqual({ webhookIds: [57] });
      return new Response(null, { status: 202 });
    });
    expect(
      await runJiraWebhookRegistrationRecovery("obsolete-registration-worker"),
    ).toBe(true);
    expect(
      await runJiraWebhookRegistrationRecovery("obsolete-registration-worker"),
    ).toBe(false);
    expect(
      await db
        .select()
        .from(schema.jiraProjectSyncTable)
        .where(eq(schema.jiraProjectSyncTable.id, interruptedPair.id)),
    ).toMatchObject([
      { generation: 2, state: "disconnected", webhookId: null },
    ]);
    expect(
      await db
        .select()
        .from(schema.jiraJobTable)
        .where(
          and(
            eq(schema.jiraJobTable.projectSyncId, interruptedPair.id),
            eq(schema.jiraJobTable.type, "register_webhook"),
          ),
        ),
    ).toMatchObject([{ state: "done", operationState: "retired" }]);
    vi.stubEnv("JIRA_WEBHOOK_SECRET", "callback-secret");
    await db
      .update(schema.jiraConnectionTable)
      .set({ tokenExpiresAt: new Date(0) })
      .where(eq(schema.jiraConnectionTable.id, row.id));
    transport.mockResolvedValueOnce(
      Response.json({ error: "invalid_grant" }, { status: 403 }),
    );
    await expect(
      getJiraAccessToken(row.id, scope.workspaceId),
    ).rejects.toHaveProperty("status", 409);
    expect(await listJiraConnections(scope.workspaceId)).toEqual([
      { ...connected, state: "reauth_required" },
    ]);
    const auditActions = await db.select({ action: audit.action }).from(audit);
    expect(auditActions.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "jira.authorization_required",
        "jira.issue_visibility_lost",
        "jira.job_needs_review",
        "jira.write_attempt_started",
      ]),
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
