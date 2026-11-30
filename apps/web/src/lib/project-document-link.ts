export function projectDocumentLink(
  value: string,
  origin: string,
  projectId?: string,
) {
  try {
    const url = new URL(value);
    const match =
      /^\/dashboard\/workspace\/[^/]+\/project\/([^/]+)\/documents$/.exec(
        url.pathname,
      );
    const id = url.searchParams.get("document");
    if (
      url.origin !== origin ||
      !match ||
      (projectId && match[1] !== projectId) ||
      !id ||
      !/^[a-z0-9_-]{1,128}$/i.test(id)
    )
      return null;
    return {
      url: url.href,
      filename: url.searchParams.get("filename") || "Document.md",
    };
  } catch {
    return null;
  }
}
