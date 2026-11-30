export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export function isTextDocument(filename: string, mimeType: string) {
  const mime = mimeType.toLowerCase().split(";")[0]!.trim();
  return (
    /\.(md|txt|text|markdown)$/i.test(filename) ||
    mime.startsWith("text/") ||
    ["application/json", "application/xml", "application/yaml"].includes(mime)
  );
}
