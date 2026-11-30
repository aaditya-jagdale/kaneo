import { HTTPException } from "hono/http-exception";
import { getPrivateObject } from "../../storage/s3";
import { isTextDocument, MAX_DOCUMENT_BYTES } from "./document-text";
import type { findDocument } from "./find-document";

type Document = Awaited<ReturnType<typeof findDocument>>;
export async function readDocumentContent(document: Document) {
  if (!isTextDocument(document.filename, document.mimeType))
    throw new HTTPException(400, {
      message: "Only text documents can be edited",
    });
  if (document.size > MAX_DOCUMENT_BYTES)
    throw new HTTPException(413, {
      message: "Document exceeds the 10 MB editing limit",
    });
  try {
    const object = await getPrivateObject(document.objectKey);
    if (!object.etag) throw new Error("Missing storage version");
    const reader = (object.body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_DOCUMENT_BYTES)
          throw new HTTPException(413, {
            message: "Document exceeds the 10 MB editing limit",
          });
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return {
      content: Buffer.concat(chunks).toString("utf8"),
      version: object.etag,
    };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(503, {
      message: "Document storage is unavailable",
    });
  }
}
