import { snapshotJiraBootstrapExports } from "../../apps/api/src/jira-sync/snapshot-bootstrap-exports";
import deleteGiteaIntegration from "../../apps/api/src/gitea-integration/controllers/delete-gitea-integration";
import { reserveIssueProvider } from "../../apps/api/src/integrations/issue-provider-ownership";
import { listIssueProviderConflicts } from "../../apps/api/src/jira-sync/list-provider-conflicts";
import { eq } from "drizzle-orm";
import { sign } from "hono/jwt";
import { expect, it, vi } from "vite-plus/test";
import db, { getDatabase, schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { jiraWebhookBinding } from "../../apps/api/src/jira-sync/webhook-binding";
import { recoverExpiredJiraJobs } from "../../apps/api/src/jira-sync/recover-expired-jobs";
import { claimJiraJob } from "../../apps/api/src/jira-sync/claim-job";
import { pruneJiraJobs } from "../../apps/api/src/jira-sync/prune-jobs";
import { settleJiraJob } from "../../apps/api/src/jira-sync/settle-job";
import { resetTestDatabase } from "./helpers/database";

it("reserves both boards, deduplicates receipts, and only claims one current job per activity", async () => {
  await resetTestDatabase();
  const [workspace] = await db
    .insert(schema.workspaceTable)
    .values({
      name: "Jira",
      slug: "jira",
      createdAt: new Date(),
    })
    .returning();
  const [first, second] = await db
    .insert(schema.projectTable)
    .values([
      { workspaceId: workspace.id, name: "First", slug: "first" },
      { workspaceId: workspace.id, name: "Second", slug: "second" },
    ])
    .returning();
  await db.insert(schema.integrationTable).values([
    { projectId: first.id, type: "github", config: "{}" },
    { projectId: first.id, type: "gitlab", config: "{}" },
    { projectId: first.id, type: "gitea", config: "{}", isActive: false },
    { projectId: first.id, type: "slack", config: "{}" },
    { projectId: second.id, type: "gitea", config: "{}" },
  ]);
  expect(await listIssueProviderConflicts()).toEqual([
    { projectId: first.id, providers: ["github", "gitlab"] },
  ]);
  await db
    .insert(schema.projectIssueProviderTable)
    .values({ projectId: second.id, provider: "gitea" });
  await expect(
    db
      .insert(schema.projectIssueProviderTable)
      .values({ projectId: second.id, provider: "jira" }),
  ).rejects.toHaveProperty("cause.code", "23505");
  await expect(
    db.transaction((tx) => reserveIssueProvider(tx, first.id, "jira")),
  ).rejects.toHaveProperty("status", 409);
  await expect(
    db.transaction((tx) => reserveIssueProvider(tx, second.id, "jira")),
  ).rejects.toHaveProperty("status", 409);
  await expect(
    db.transaction((tx) => reserveIssueProvider(tx, second.id, "gitea")),
  ).resolves.toBeUndefined();
  await deleteGiteaIntegration(second.id);
  await expect(
    db.transaction((tx) => reserveIssueProvider(tx, second.id, "jira")),
  ).resolves.toBeUndefined();
  const connectionValues = {
    workspaceId: workspace.id,
    cloudId: "cloud",
    siteUrl: "https://scratch.atlassian.net",
    connectedAccountId: "account",
    credentialsEncrypted: "test-fixture",
  };
  const [connection] = await db
    .insert(schema.jiraConnectionTable)
    .values(connectionValues)
    .returning();
  const pairingValues = {
    workspaceId: workspace.id,
    connectionId: connection.id,
    cloudId: connection.cloudId,
    projectId: first.id,
    jiraBoardId: "1",
    jiraProjectId: "100",
    issueTypeId: "101",
    fieldMapping: {},
    statusMapping: {},
    state: "active" as const,
    visibilityGate: "open" as const,
    webhookId: "53",
    webhookGeneration: 2,
  };
  const [pairing] = await db
    .insert(schema.jiraProjectSyncTable)
    .values(pairingValues)
    .returning();
  await expect(
    db
      .insert(schema.jiraProjectSyncTable)
      .values({ ...pairingValues, jiraBoardId: "2" }),
  ).rejects.toHaveProperty("cause.constraint", "jira_project_sync_kaneo_board");
  await expect(
    db
      .insert(schema.jiraProjectSyncTable)
      .values({ ...pairingValues, projectId: second.id }),
  ).rejects.toHaveProperty("cause.constraint", "jira_project_sync_jira_board");
  await expect(
    db
      .insert(schema.jiraProjectSyncTable)
      .values({ ...pairingValues, projectId: second.id, cloudId: "other" }),
  ).rejects.toHaveProperty(
    "cause.constraint",
    "jira_project_sync_connection_fk",
  );

  const jobValues = {
    type: "refresh_issue",
    projectSyncId: pairing.id,
    generation: pairing.generation,
  };
  const receipt = {
    ...jobValues,
    aggregateKey: "cloud:issue:1",
    dedupeKey: "event-1",
  };
  await db.insert(schema.jiraJobTable).values(receipt);
  const duplicate = await db
    .insert(schema.jiraJobTable)
    .values(receipt)
    .onConflictDoNothing({ target: schema.jiraJobTable.dedupeKey })
    .returning();
  expect(duplicate).toEqual([]);
  await db.insert(schema.jiraJobTable).values([
    { ...jobValues, aggregateKey: "cloud:issue:1", type: "refresh_comment" },
    { ...jobValues, aggregateKey: "cloud:issue:2" },
    { ...jobValues, aggregateKey: "cloud:issue:3", generation: 0 },
  ]);

  const claims = (
    await Promise.all(
      Array.from({ length: 8 }, (_, index) => claimJiraJob("worker-" + index)),
    )
  ).filter((claim) => claim !== null);
  expect(claims.map((claim) => claim.aggregateKey).sort()).toEqual([
    "cloud:issue:1",
    "cloud:issue:2",
  ]);
  expect(
    claims.every((claim) => claim.fence === 1n && claim.attempts === 1),
  ).toBe(true);
  expect(await claimJiraJob("worker")).toBeNull();

  const interrupted = claims.find(
    (claim) => claim.aggregateKey === "cloud:issue:1",
  )!;
  const retryable = claims.find(
    (claim) => claim.aggregateKey === "cloud:issue:2",
  )!;
  await db
    .update(schema.jiraJobTable)
    .set({ claimExpires: new Date(0), operationState: "in_flight" })
    .where(eq(schema.jiraJobTable.id, interrupted.id));
  await db
    .update(schema.jiraJobTable)
    .set({ claimExpires: new Date(0) })
    .where(eq(schema.jiraJobTable.id, retryable.id));
  expect(await recoverExpiredJiraJobs()).toEqual(
    expect.arrayContaining([
      { id: interrupted.id, state: "needs_review" },
      { id: retryable.id, state: "pending" },
    ]),
  );
  expect(await claimJiraJob("recovered-worker")).toMatchObject({
    id: retryable.id,
    fence: 3n,
  });
  expect(await claimJiraJob("recovered-worker")).toBeNull();

  const linkValues = {
    projectSyncId: pairing.id,
    taskId: "local-task",
    jiraIssueId: "101",
    snapshot: {},
  };
  const [link] = await db
    .insert(schema.jiraIssueLinkTable)
    .values(linkValues)
    .returning();
  expect(link.visibility).toBe("unknown");
  await expect(
    db
      .insert(schema.jiraIssueLinkTable)
      .values({ ...linkValues, taskId: "other-task" }),
  ).rejects.toHaveProperty("cause.code", "23505");
  const [commentLink] = await db
    .insert(schema.jiraCommentLinkTable)
    .values({
      issueLinkId: link.id,
      commentId: "local-comment",
      jiraCommentId: "202",
      origin: "jira",
    })
    .returning();
  expect(commentLink.visibility).toBe("unknown");

  vi.stubEnv("JIRA_WEBHOOK_SECRET", "test-callback-secret");
  vi.stubEnv("JIRA_OAUTH_CLIENT_SECRET", "test-oauth-secret");
  try {
    const { app } = createApp();
    const [otherPairing] = await db
      .insert(schema.jiraProjectSyncTable)
      .values({
        ...pairingValues,
        projectId: second.id,
        jiraBoardId: "2",
        webhookId: "54",
      })
      .returning();
    const binding = jiraWebhookBinding("test-callback-secret", pairing.id, 2);
    const staleBinding = jiraWebhookBinding(
      "test-callback-secret",
      pairing.id,
      1,
    );
    const token = await sign(
      { iat: Math.floor(Date.now() / 1000) },
      "test-oauth-secret",
    );
    const invalidToken = await sign({}, "wrong-secret");
    const delivery = {
      webhookEvent: "comment_created",
      matchedWebhookIds: [53],
      issue: { id: "101", fields: { description: "private text" } },
      comment: { id: "202", body: "private comment" },
    };
    const send = (
      body = delivery,
      signature = token,
      callback = binding,
      target = pairing.id,
    ) =>
      app.request(`/api/jira/webhooks/${target}/${callback}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${signature}`,
          "X-Atlassian-Webhook-Identifier": "jira-delivery-1",
        },
        body: JSON.stringify(body),
      });
    expect((await send(delivery, invalidToken)).status).toBe(401);
    expect((await send(delivery, token, staleBinding)).status).toBe(404);
    expect(
      (
        await send(
          { ...delivery, matchedWebhookIds: [54] },
          token,
          binding,
          otherPairing.id,
        )
      ).status,
    ).toBe(404);

    expect((await send({ ...delivery, matchedWebhookIds: [54] })).status).toBe(
      404,
    );
    expect(
      (
        await send({
          ...delivery,
          comment: { ...delivery.comment, body: "x".repeat(256 * 1024) },
        })
      ).status,
    ).toBe(413);
    const failure = vi
      .spyOn(getDatabase(), "transaction")
      .mockRejectedValueOnce(new Error("test outage"));
    expect((await send()).status).toBe(503);
    failure.mockRestore();
    const accepted = await Promise.all([send(), send()]);
    expect(accepted.map((response) => response.status)).toEqual([204, 204]);
    const recordedJobs = await db
      .select()
      .from(schema.jiraJobTable)
      .then((rows) =>
        rows.filter((row) => row.dedupeKey?.includes("jira-delivery-1")),
      );
    expect(recordedJobs).toHaveLength(1);
    const [recorded] = recordedJobs;
    expect(recorded).toMatchObject({
      type: "refresh_comment",
      aggregateKey: JSON.stringify(["cloud", "101"]),
      payload: { issueId: "101", event: "comment_created", commentId: "202" },
    });
    const claimed = await claimJiraJob("webhook-worker");
    expect(claimed?.id).toBe(recorded.id);
    expect(await claimJiraJob("webhook-worker")).toBeNull();

    const apply = vi.fn(async () => {});
    expect(
      await settleJiraJob({ ...claimed!, fence: 0n }, { state: "done" }, apply),
    ).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(
      await settleJiraJob(claimed!, { state: "done" }, async (tx) => {
        await tx
          .update(schema.jiraJobTable)
          .set({ claimExpires: new Date(0) })
          .where(eq(schema.jiraJobTable.id, claimed!.id));
      }),
    ).toBe(false);
    expect(await settleJiraJob(claimed!, { state: "done" }, apply)).toBe(true);
    expect(apply).toHaveBeenCalledOnce();
    expect(await settleJiraJob(claimed!, { state: "done" }, apply)).toBe(false);

    const [previouslyAttempted, newcomer] = await db
      .insert(schema.taskTable)
      .values([
        { projectId: first.id, title: "Previous batch member", number: 1 },
        { projectId: first.id, title: "New bootstrap task", number: 2 },
      ])
      .returning();
    await db.insert(schema.jiraJobTable).values({
      projectSyncId: pairing.id,
      generation: 1,
      type: "bootstrap_export",
      aggregateKey: "previous-bootstrap",
      state: "needs_review",
      operationState: "outcome_unknown",
      payload: { taskIds: [previouslyAttempted!.id] },
    });
    await db.transaction((tx) =>
      snapshotJiraBootstrapExports(tx, {
        pairingId: pairing.id,
        generation: 2,
        projectId: first.id,
        workspaceId: workspace.id,
      }),
    );
    const newExports = await db
      .select()
      .from(schema.jiraJobTable)
      .where(eq(schema.jiraJobTable.type, "bootstrap_export"));
    expect(
      newExports.filter(({ generation }) => generation === 2),
    ).toMatchObject([
      { payload: { taskIds: [newcomer!.id], requiresLegacyReview: false } },
    ]);

    const job = schema.jiraJobTable;
    const oldJob = {
      projectSyncId: pairing.id,
      generation: 1,
      type: "refresh_issue",
      runAt: new Date(0),
    };
    await db.insert(job).values([
      {
        ...oldJob,
        id: "expired-receipt",
        aggregateKey: "expired-receipt",
        state: "done",
      },
      { ...oldJob, id: "pending-receipt", aggregateKey: "pending-receipt" },
      {
        ...oldJob,
        id: "review-job",
        aggregateKey: "review-job",
        type: "push_issue",
        state: "needs_review",
      },
      {
        ...oldJob,
        id: "create-evidence",
        aggregateKey: "create-evidence",
        type: "create_issue",
        operationState: "confirmed",
        state: "done",
      },
      {
        ...oldJob,
        id: "active-repair",
        aggregateKey: "active-repair",
        type: "repair_board",
        state: "running",
      },
      {
        ...oldJob,
        id: "repair-failure",
        aggregateKey: "repair-failure",
        state: "failed",
        payload: { repairId: "active-repair" },
      },
    ]);
    await Promise.all([pruneJiraJobs(), pruneJiraJobs()]);
    const remaining = (await db.select({ id: job.id }).from(job)).map(
      ({ id }) => id,
    );
    expect(remaining).toEqual(
      expect.arrayContaining([
        recorded.id,
        "pending-receipt",
        "review-job",
        "create-evidence",
        "active-repair",
        "repair-failure",
      ]),
    );
    expect(remaining).not.toContain("expired-receipt");
  } finally {
    vi.unstubAllEnvs();
  }
});
