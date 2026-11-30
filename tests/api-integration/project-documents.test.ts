import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

beforeEach(resetTestDatabase);

it("paginates finalized task attachments without leaking drafts, other projects or storage keys", async () => {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  const other = await createProjectFixture({ workspaceId: workspace.id });
  const [task, otherTask] = await db
    .insert(schema.taskTable)
    .values([
      { projectId: project.id, title: "Design", status: "to-do" },
      { projectId: other.project.id, title: "Other", status: "to-do" },
    ])
    .returning();
  const asset = (id: string, surface = "description") => ({
    id,
    projectId: project.id,
    workspaceId: workspace.id,
    taskId: task.id,
    objectKey: `private/${randomUUID()}`,
    filename: `${id}.txt`,
    mimeType: "text/plain",
    size: 10,
    surface,
  });
  await db
    .insert(schema.assetTable)
    .values([
      ...Array.from({ length: 101 }, (_, index) =>
        asset(
          `file-${String(index).padStart(3, "0")}`,
          index % 2 ? "description" : "comment",
        ),
      ),
      { ...asset("draft", "draft"), taskId: null },
      asset("pending", "draft-pending"),
      { ...asset("other"), projectId: other.project.id, taskId: otherTask.id },
    ]);
  mockAuthenticatedSession(user);
  const { app } = createApp();
  const first = await app.request(
    `/api/project/${project.id}/documents?page=1`,
  );
  expect(first.status).toBe(200);
  const body = await first.json();
  expect(body.documents).toHaveLength(100);
  expect(body.nextPage).toBe(2);
  const second = await app.request(
    `/api/project/${project.id}/documents?page=2`,
  );
  const last = await second.json();
  expect(last.documents).toHaveLength(1);
  expect(last.nextPage).toBeNull();
  const documents = [...body.documents, ...last.documents];
  expect(new Set(documents.map((document) => document.id)).size).toBe(101);
  expect(
    documents.every(
      (document) =>
        document.taskId === task.id && document.taskTitle === "Design",
    ),
  ).toBe(true);
  expect(JSON.stringify(documents)).not.toContain("private/");
  expect(documents.every((document) => document.id.startsWith("file-"))).toBe(
    true,
  );
  expect(
    (await app.request(`/api/project/${project.id}/documents?page=0`)).status,
  ).toBe(400);
  const outsider = await createWorkspaceMember({ role: "owner" });
  mockAuthenticatedSession(outsider.user);
  expect(
    (await app.request(`/api/project/${project.id}/documents`)).status,
  ).toBe(404);
});

it("requires task read permission even when the project is readable", async () => {
  const { user, workspace } = await createWorkspaceMember({
    role: "project-only",
  });
  await db.insert(schema.workspaceRoleTable).values({
    workspaceId: workspace.id,
    role: "project-only",
    permission: JSON.stringify({ project: ["read"] }),
  });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  mockAuthenticatedSession(user);
  const { app } = createApp();
  expect(
    (await app.request(`/api/project/${project.id}/documents`)).status,
  ).toBe(403);
});
