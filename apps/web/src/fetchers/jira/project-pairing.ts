import { client } from "@kaneo/libs";
import type { InferRequestType } from "hono";
import { HttpError } from "@/lib/http-error";

const pairing = client.jira.projects[":projectId"].pairing;
const boards =
  client.jira.workspaces[":workspaceId"].connections[":connectionId"].boards;

export type JiraPairingInput = InferRequestType<typeof pairing.$post>["json"];
export type JiraPriorityMapping = NonNullable<
  InferRequestType<
    (typeof pairing)[":pairingId"]["approve"]["$post"]
  >["json"]["priorityMapping"]
>;

export async function getJiraProjectPairing(projectId: string) {
  const response = await pairing.$get({ param: { projectId } });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function reserveJiraProjectPairing(
  projectId: string,
  json: JiraPairingInput,
) {
  const response = await pairing.$post({ param: { projectId }, json });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function disconnectJiraProjectPairing(
  projectId: string,
  pairingId: string,
) {
  const response = await pairing[":pairingId"].$delete({
    param: { projectId, pairingId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function pauseJiraProjectPairing(
  projectId: string,
  pairingId: string,
) {
  const response = await pairing[":pairingId"].pause.$post({
    param: { projectId, pairingId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function repairJiraProjectPairing(
  projectId: string,
  pairingId: string,
) {
  const response = await pairing[":pairingId"].repair.$post({
    param: { projectId, pairingId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function listJiraBoards(
  workspaceId: string,
  connectionId: string,
  startAt: number,
) {
  const response = await boards.$get({
    param: { workspaceId, connectionId },
    query: { startAt: String(startAt) },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function listJiraDestinations(
  workspaceId: string,
  connectionId: string,
  jiraBoardId: string,
  jiraProjectId?: string,
) {
  const response = await boards[":jiraBoardId"].destinations.$get({
    param: { workspaceId, connectionId, jiraBoardId },
    query: { jiraProjectId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function previewJiraProjectBootstrap(
  projectId: string,
  pairingId: string,
  query: { nextPageToken?: string; afterTaskId?: string },
) {
  const response = await pairing[":pairingId"].preview.$get({
    param: { projectId, pairingId },
    query,
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function approveJiraProjectBootstrap(
  projectId: string,
  pairingId: string,
  scopeHash: string,
  statusMapping: Record<string, string>,
  priorityMapping: JiraPriorityMapping,
  assigneeMapping: Record<string, string>,
) {
  const response = await pairing[":pairingId"].approve.$post({
    param: { projectId, pairingId },
    json: {
      jiraAudienceApproved: true,
      kaneoAudienceApproved: true,
      scopeHash,
      statusMapping,
      priorityMapping,
      assigneeMapping,
    },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function listJiraProjectReviews(
  projectId: string,
  pairingId: string,
  after?: string,
) {
  const response = await pairing[":pairingId"].reviews.$get({
    param: { projectId, pairingId },
    query: { after },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function verifyJiraReviewCandidate(
  projectId: string,
  pairingId: string,
  jobId: string,
  candidateId: string,
) {
  const response = await pairing[":pairingId"].reviews[
    ":jobId"
  ].candidate.$post({
    param: { projectId, pairingId, jobId },
    json: { candidateId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export async function decideJiraProjectReview(
  projectId: string,
  pairingId: string,
  jobId: string,
  action: "retry" | "discard",
  taskId?: string,
) {
  const response = await pairing[":pairingId"].reviews[":jobId"].decision.$post(
    {
      param: { projectId, pairingId, jobId },
      json:
        action === "retry"
          ? { action, acknowledgeDuplicateRisk: true, taskId }
          : { action, taskId },
    },
  );
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
