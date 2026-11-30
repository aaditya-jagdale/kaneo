import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const storage = vi.hoisted(() => ({
  objects: new Map<string, { content: string; version: string }>(),
  fail: false,
  counter: 0,
}));
vi.mock("../../apps/api/src/storage/s3", async (original) => ({
  ...(await original<typeof import("../../apps/api/src/storage/s3")>()),
  writeDocumentObject: async (
    key: string,
    content: string,
    _mime: string,
    version?: string,
  ) => {
    if (storage.fail) throw new Error("secret-endpoint-failure");
    const existing = storage.objects.get(key);
    if (version && existing?.version !== version)
      throw { $metadata: { httpStatusCode: 412 } };
    storage.objects.set(key, {
      content,
      version: `"version-${++storage.counter}"`,
    });
  },
  getPrivateObject: async (key: string) => {
    const object = storage.objects.get(key);
    if (!object || storage.fail) throw new Error("secret-object-key");
    return {
      body: new Response(object.content).body,
      etag: object.version,
      contentType: "text/markdown",
    };
  },
}));
beforeEach(async () => {
  await resetTestDatabase();
  storage.objects.clear();
  storage.counter = 0;
  storage.fail = false;
});
const json = (method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

it("creates, edits, links, rejects stale edits and deletes a shared Markdown document", async () => {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  mockAuthenticatedSession(user);
  const { app } = createApp();
  const base = `/api/project/${project.id}/documents`;
  const created = await app.request(base, json("POST", { filename: "Guide" }));
  expect(created.status).toBe(200);
  const { id } = await created.json();
  const [asset] = await db
    .select()
    .from(schema.assetTable)
    .where(eq(schema.assetTable.id, id));
  expect(asset.filename).toBe("Guide.md");
  expect(asset.taskId).toBeNull();
  const list = await (await app.request(base)).json();
  expect(list.documents.map((file) => file.id)).toContain(id);
  const initial = await (await app.request(`${base}/${id}/content`)).json();
  expect(initial.content).toBe("");
  expect(
    (
      await app.request(
        `${base}/${id}`,
        json("PUT", { content: "# Updated", version: initial.version }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await app.request(
        `${base}/${id}`,
        json("PUT", { content: "lost edit", version: initial.version }),
      )
    ).status,
  ).toBe(409);
  const latest = await (await app.request(`${base}/${id}/content`)).json();
  expect(latest.content).toBe("# Updated");
  const url = `http://localhost:5173/dashboard/workspace/${workspace.id}/project/${project.id}/documents?document=${id}&filename=Guide.md`;
  const [linked, notLinked] = await db
    .insert(schema.taskTable)
    .values([
      {
        projectId: project.id,
        title: "Linked task",
        status: "to-do",
        description: `<kaneo-attachment url="${url}" filename="Guide.md" />`,
      },
      {
        projectId: project.id,
        title: "Other task",
        status: "to-do",
        number: 2,
        description: url.replace(`document=${id}`, `document=${id}extra`),
      },
    ])
    .returning();
  const tasks = await (await app.request(`${base}/${id}/tasks`)).json();
  expect(tasks.tasks.map((task) => task.id)).toContain(linked.id);
  expect(tasks.tasks.map((task) => task.id)).not.toContain(notLinked.id);
  await db
    .update(schema.taskTable)
    .set({ description: "Unlinked" })
    .where(eq(schema.taskTable.id, linked.id));
  const unlinked = await (await app.request(`${base}/${id}/tasks`)).json();
  expect(unlinked.tasks.map((task) => task.id)).not.toContain(linked.id);
  expect(
    (await app.request(`${base}/${id}`, { method: "DELETE" })).status,
  ).toBe(204);
  expect((await app.request(`${base}/${id}/content`)).status).toBe(404);
  expect(
    await db.query.storageCleanupTable.findFirst({
      where: eq(schema.storageCleanupTable.objectKey, asset.objectKey),
    }),
  ).toBeDefined();
});

it("enforces project boundaries, read-only roles and filename validation", async () => {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  const other = await createProjectFixture({ workspaceId: workspace.id });
  mockAuthenticatedSession(user);
  const { app } = createApp();
  const base = `/api/project/${project.id}/documents`;
  const { id } = await (
    await app.request(base, json("POST", { filename: "Guide.md" }))
  ).json();
  for (const method of ["GET", "PUT", "DELETE"]) {
    const url = `/api/project/${other.project.id}/documents/${id}${method === "GET" ? "/content" : ""}`;
    const response = await app.request(
      url,
      method === "PUT"
        ? json("PUT", { content: "intruder", version: "v1" })
        : { method },
    );
    expect(response.status).toBe(404);
  }
  for (const filename of ["../escape", "bad\nname", " "])
    expect((await app.request(base, json("POST", { filename }))).status).toBe(
      400,
    );
  await db
    .update(schema.workspaceUserTable)
    .set({ role: "document-reader" })
    .where(eq(schema.workspaceUserTable.userId, user.id));
  await db.insert(schema.workspaceRoleTable).values({
    workspaceId: workspace.id,
    role: "document-reader",
    permission: JSON.stringify({ project: ["read"], task: ["read"] }),
  });
  expect((await app.request(`${base}/${id}/content`)).status).toBe(200);
  expect(
    (await app.request(base, json("POST", { filename: "Denied" }))).status,
  ).toBe(403);
  expect(
    (
      await app.request(
        `${base}/${id}`,
        json("PUT", { content: "Denied", version: "v1" }),
      )
    ).status,
  ).toBe(403);
  expect(
    (await app.request(`${base}/${id}`, { method: "DELETE" })).status,
  ).toBe(403);
});

it("edits existing task text attachments, refuses binary edits, and preserves content on storage failure", async () => {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  const [task] = await db
    .insert(schema.taskTable)
    .values({ projectId: project.id, title: "Task", status: "to-do" })
    .returning();
  const [asset, image] = await db
    .insert(schema.assetTable)
    .values([
      {
        projectId: project.id,
        workspaceId: workspace.id,
        taskId: task.id,
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 3,
        objectKey: "original",
        surface: "description",
      },
      {
        projectId: project.id,
        workspaceId: workspace.id,
        taskId: task.id,
        filename: "photo.png",
        mimeType: "image/png",
        size: 3,
        objectKey: "image",
        surface: "description",
      },
    ])
    .returning();
  storage.objects.set("original", { content: "old", version: '"old"' });
  mockAuthenticatedSession(user);
  const { app } = createApp();
  const base = `/api/project/${project.id}/documents`;
  expect(
    (
      await app.request(
        `${base}/${asset.id}`,
        json("PUT", { content: "new", version: '"old"' }),
      )
    ).status,
  ).toBe(200);
  const current = storage.objects.get("original")!;
  expect(current.content).toBe("new");
  expect(
    (
      await app.request(
        `${base}/${image.id}`,
        json("PUT", { content: "binary", version: "v1" }),
      )
    ).status,
  ).toBe(400);
  storage.fail = true;
  const failed = await app.request(
    `${base}/${asset.id}`,
    json("PUT", { content: "failed", version: current.version }),
  );
  expect(failed.status).toBe(503);
  expect(JSON.stringify(await failed.json())).not.toContain("secret-");
  expect(storage.objects.get("original")!.content).toBe("new");
});
