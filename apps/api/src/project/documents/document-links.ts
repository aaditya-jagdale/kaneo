import { contentReferencesAsset } from "../../storage/cleanup-assets";

export function referencesDocument(
  content: string | null,
  projectId: string,
  documentId: string,
) {
  if (contentReferencesAsset(content, documentId)) return true;
  const origin = process.env.KANEO_CLIENT_URL || "http://localhost:5173";
  for (const match of (content ?? "").matchAll(/https?:\/\/[^\s<>"']+/g)) {
    try {
      const url = new URL(
        match[0].replace(/&amp;/g, "&").replace(/[),.]+$/, ""),
      );
      if (
        url.origin === new URL(origin).origin &&
        url.pathname.endsWith(`/project/${projectId}/documents`) &&
        url.searchParams.get("document") === documentId
      )
        return true;
    } catch {
      /* Not a URL. */
    }
  }
  return false;
}
