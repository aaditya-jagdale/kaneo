import { getDocumentContent } from "@/fetchers/project/document-actions";
import { getApiUrl } from "@/fetchers/get-api-url";
import { HttpError } from "@/lib/http-error";
import type { ProjectDocument } from "./types";

export function documentPreviewKind(
  document: Pick<ProjectDocument, "mimeType" | "size"> & { filename?: string },
) {
  const mime = document.mimeType.toLowerCase().split(";")[0].trim();
  if (document.size > 10 * 1024 * 1024) return "unsupported";
  if (
    document.filename?.toLowerCase().endsWith(".md") ||
    ["text/markdown", "text/x-markdown"].includes(mime)
  )
    return "markdown";
  if (/\.(txt|text|markdown)$/i.test(document.filename ?? "")) return "text";
  if (
    [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/avif",
      "image/apng",
    ].includes(mime)
  )
    return "image";
  if (
    mime.startsWith("text/") ||
    ["application/json", "application/xml", "application/yaml"].includes(mime)
  )
    return "text";
  return "unsupported";
}

export function documentAssetUrl(id: string) {
  return getApiUrl(`asset/${encodeURIComponent(id)}`);
}

export async function loadDocument(
  document: ProjectDocument,
  signal: AbortSignal,
  projectId: string,
): Promise<{ text: string | null; blob: Blob | null; version?: string }> {
  if (documentPreviewKind(document) !== "image") {
    const result = await getDocumentContent(projectId, document.id, signal);
    return { text: result.content, blob: null, version: result.version };
  }
  const response = await fetch(documentAssetUrl(document.id), {
    credentials: "include",
    signal,
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  const blob = await response.blob();
  if (blob.size > 10 * 1024 * 1024) throw new Error("Preview too large");
  return { text: null, blob: new Blob([blob], { type: document.mimeType }) };
}
