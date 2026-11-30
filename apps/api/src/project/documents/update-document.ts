import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { writeDocumentObject } from "../../storage/s3";
import { documentWhere } from "./find-document";
import { readDocumentContent } from "./read-document-content";
import { MAX_DOCUMENT_BYTES } from "./document-text";

export async function updateDocument(
  projectId: string,
  id: string,
  content: string,
  version: string,
) {
  const size = Buffer.byteLength(content, "utf8");
  if (size > MAX_DOCUMENT_BYTES)
    throw new HTTPException(413, {
      message: "Document exceeds the 10 MB editing limit",
    });
  await db.transaction(async (tx) => {
    const [document] = await tx
      .select()
      .from(assetTable)
      .where(documentWhere(projectId, id))
      .for("update");
    if (!document)
      throw new HTTPException(404, { message: "Document not found" });
    const current = await readDocumentContent(document);
    if (current.version !== version)
      throw new HTTPException(409, {
        message:
          "Document changed. Copy your edits, then reload before saving.",
      });
    try {
      await writeDocumentObject(
        document.objectKey,
        content,
        document.mimeType,
        version,
      );
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === 412
      )
        throw new HTTPException(409, {
          message:
            "Document changed. Copy your edits, then reload before saving.",
        });
      throw new HTTPException(503, {
        message: "Document storage is unavailable",
      });
    }
    await tx
      .update(assetTable)
      .set({ size })
      .where(documentWhere(projectId, id));
  });
  await publishEvent("project.updated", { projectId });
  return { id };
}
