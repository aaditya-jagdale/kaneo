import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

export async function getProjectDocuments(
  id: string,
  page: number,
  signal?: AbortSignal,
) {
  const response = await client.project[":id"].documents.$get(
    { param: { id }, query: { page: String(page) } },
    { init: { signal } },
  );
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
