import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

export async function createDocument(id: string, filename: string) {
  const response = await client.project[":id"].documents.$post({
    param: { id },
    json: { filename },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
export async function getDocumentContent(
  id: string,
  documentId: string,
  signal?: AbortSignal,
) {
  const response = await client.project[":id"].documents[
    ":documentId"
  ].content.$get({ param: { id, documentId } }, { init: { signal } });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
export async function saveDocument(
  id: string,
  documentId: string,
  content: string,
  version: string,
) {
  const response = await client.project[":id"].documents[":documentId"].$put({
    param: { id, documentId },
    json: { content, version },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
export async function deleteDocument(id: string, documentId: string) {
  const response = await client.project[":id"].documents[":documentId"].$delete(
    { param: { id, documentId } },
  );
  if (!response.ok) throw await HttpError.fromResponse(response);
}
export async function getDocumentTasks(
  id: string,
  documentId: string,
  page: number,
  signal?: AbortSignal,
) {
  const response = await client.project[":id"].documents[
    ":documentId"
  ].tasks.$get(
    { param: { id, documentId }, query: { page: String(page) } },
    { init: { signal } },
  );
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
