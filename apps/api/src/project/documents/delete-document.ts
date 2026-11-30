import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { queueStorageCleanup } from "../../storage/cleanup-queue";
import { documentWhere } from "./find-document";

export async function deleteDocument(projectId: string, id: string) {
  await db.transaction(async (tx) => {
    const [document] = await tx
      .delete(assetTable)
      .where(documentWhere(projectId, id))
      .returning({ key: assetTable.objectKey });
    if (!document)
      throw new HTTPException(404, { message: "Document not found" });
    await queueStorageCleanup(tx, [document.key]);
  });
  await publishEvent("project.updated", { projectId });
}
