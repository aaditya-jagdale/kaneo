import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { listProjectDocuments } from "../../apps/api/src/project/documents/list-project-documents";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const { readObject } = vi.hoisted(() => ({
  readObject: vi.fn(async () => ({
    body: new Uint8Array([1, 2, 3]),
    contentType: "image/png",
    contentLength: 3,
  })),
}));
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: readObject,
}));

describe("API integration: public project asset visibility", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    readObject.mockClear();
  });

  it("serves public descriptions but denies anonymous and other-workspace access to comment assets", async () => {
    const member = await createWorkspaceMember();
    const outsider = await createWorkspaceMember();
    const { project } = await createProjectFixture({
      workspaceId: member.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ isPublic: true })
      .where(eq(schema.projectTable.id, project.id));
    const assets = await db
      .insert(schema.assetTable)
      .values(
        ["description", "comment"].map((surface) => ({
          workspaceId: member.workspace.id,
          projectId: project.id,
          objectKey: randomUUID(),
          filename: "image.png",
          mimeType: "image/png",
          size: 3,
          surface,
          createdBy: member.user.id,
        })),
      )
      .returning();
    const description = assets.find((a) => a.surface === "description");
    const comment = assets.find((a) => a.surface === "comment");
    const { app } = createApp();
    mockAnonymousSession();
    const publicResponse = await app.request(`/api/asset/${description?.id}`);
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.headers.get("cache-control")).toMatch(/^public,/);
    expect((await app.request(`/api/asset/${comment?.id}`)).status).toBe(401);
    expect(readObject).toHaveBeenCalledTimes(1);

    mockAuthenticatedSession(outsider.user);
    expect((await app.request(`/api/asset/${comment?.id}`)).status).toBe(404);
    expect(readObject).toHaveBeenCalledTimes(1);

    mockAuthenticatedSession(member.user);
    const privateResponse = await app.request(`/api/asset/${comment?.id}`);
    expect(privateResponse.status).toBe(200);
    expect(privateResponse.headers.get("cache-control")).toMatch(/^private,/);
    expect(readObject).toHaveBeenCalledTimes(2);
  });
  it("hides expired Jira task attachments from downloads and document listings", async () => {
    const member = await createWorkspaceMember();
    const workspaceId = member.workspace.id;
    const { project } = await createProjectFixture({ workspaceId });
    const projectId = project.id;
    await db
      .update(schema.projectTable)
      .set({ isPublic: true })
      .where(eq(schema.projectTable.id, projectId));
    const [task] = await db
      .insert(schema.taskTable)
      .values({ projectId, title: "Linked task", number: 1 })
      .returning();
    const { id: taskId } = task!;
    const cloudId = randomUUID();
    const [connection] = await db
      .insert(schema.jiraConnectionTable)
      .values({
        workspaceId,
        cloudId,
        siteUrl: "https://example.atlassian.net",
        connectedAccountId: "account",
        credentialsEncrypted: "unused",
      })
      .returning();
    const [pairing] = await db
      .insert(schema.jiraProjectSyncTable)
      .values({
        workspaceId,
        cloudId,
        connectionId: connection!.id,
        projectId,
        jiraBoardId: "1",
        jiraProjectId: "10000",
        issueTypeId: "10001",
        fieldMapping: {},
        statusMapping: {},
        state: "active",
        visibilityGate: "open",
        approvedAt: new Date(),
      })
      .returning();
    await db.insert(schema.jiraIssueLinkTable).values({
      projectSyncId: pairing!.id,
      taskId,
      jiraIssueId: "1",
      snapshot: {},
      visibility: "ok",
      verifiedAt: new Date(),
    });
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId,
        projectId,
        taskId,
        objectKey: randomUUID(),
        filename: "image.png",
        mimeType: "image/png",
        size: 3,
      })
      .returning();
    const { app } = createApp();
    const url = `/api/asset/${asset!.id}`;
    mockAnonymousSession();
    expect((await app.request(url)).status).toBe(401);
    mockAuthenticatedSession(member.user);
    expect((await app.request(url)).status).toBe(200);
    expect((await listProjectDocuments(projectId, 1)).documents).toHaveLength(
      1,
    );

    await db
      .update(schema.jiraIssueLinkTable)
      .set({ verifiedAt: new Date(0) })
      .where(eq(schema.jiraIssueLinkTable.taskId, taskId));
    expect((await app.request(url)).status).toBe(404);
    expect((await listProjectDocuments(projectId, 1)).documents).toEqual([]);
    expect(readObject).toHaveBeenCalledTimes(1);
  });
});
