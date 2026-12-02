import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

const workspaces = client.jira.workspaces[":workspaceId"];

export async function listWorkspaceJiraConnections(workspaceId: string) {
  const response = await workspaces.connections.$get({
    param: { workspaceId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function startWorkspaceJiraConnection(
  workspaceId: string,
  siteUrl: string,
) {
  const response = await workspaces.oauth.start.$post({
    param: { workspaceId },
    json: { siteUrl },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function completeWorkspaceJiraConnection(
  workspaceId: string,
  json: { siteUrl: string; state: string; code: string },
) {
  const response = await workspaces.oauth.complete.$post({
    param: { workspaceId },
    json,
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
