import { documentAssetUrl } from "./document-content";

export async function downloadDocument(id: string, filename: string) {
  const response = await fetch(documentAssetUrl(id), {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Download failed");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
