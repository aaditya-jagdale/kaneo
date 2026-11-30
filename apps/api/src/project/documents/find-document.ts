import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { assetTable } from "../../database/schema";

export const documentWhere = (projectId: string, documentId: string) =>
  and(
    eq(assetTable.projectId, projectId),
    eq(assetTable.id, documentId),
    inArray(assetTable.surface, ["document", "description", "comment"]),
  );

export async function findDocument(projectId: string, documentId: string) {
  const [document] = await db
    .select()
    .from(assetTable)
    .where(documentWhere(projectId, documentId));
  if (!document)
    throw new HTTPException(404, { message: "Document not found" });
  return document;
}
