import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable, projectTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { applyKeyPrefix, writeDocumentObject } from "../../storage/s3";
import { queueStorageCleanup } from "../../storage/cleanup-queue";

export async function createDocument(
  projectId: string,
  userId: string,
  filename: string,
) {
  const id = createId();
  const name = /\.md$/i.test(filename) ? filename : `${filename}.md`;
  const key = applyKeyPrefix(
    process.env.S3_KEY_PREFIX?.trim() || "",
    `projects/${projectId}/documents/${id}.md`,
  );
  let created: { id: string };
  try {
    created = await db.transaction(async (tx) => {
      const [project] = await tx
        .select()
        .from(projectTable)
        .where(eq(projectTable.id, projectId))
        .for("share");
      if (!project)
        throw new HTTPException(404, { message: "Project not found" });
      await writeDocumentObject(key, "", "text/markdown");
      const [document] = await tx
        .insert(assetTable)
        .values({
          id,
          projectId,
          workspaceId: project.workspaceId,
          filename: name,
          mimeType: "text/markdown",
          size: 0,
          kind: "attachment",
          surface: "document",
          objectKey: key,
          createdBy: userId,
        })
        .returning({ id: assetTable.id });
      if (!document)
        throw new HTTPException(500, { message: "Failed to create document" });
      return document;
    });
  } catch (error) {
    await queueStorageCleanup(db, [key]);
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(503, {
      message: "Document storage is unavailable",
    });
  }
  await publishEvent("project.updated", { projectId });
  return created;
}
