import { client } from "@kaneo/libs";
import type { InferRequestType } from "hono/client";
import { HttpError } from "@/lib/http-error";

const endpoint = client.workspace[":workspaceId"].members["import-entra"].$post;

type ImportEntraMembersRequest = InferRequestType<typeof endpoint>;

export async function importEntraMembers(request: ImportEntraMembersRequest) {
  const response = await endpoint(request);
  if (!response.ok) {
    throw await HttpError.fromResponse(response);
  }
  return response.json();
}
