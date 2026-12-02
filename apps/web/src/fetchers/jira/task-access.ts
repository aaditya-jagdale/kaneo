import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

export async function verifyJiraTaskAccess(projectId: string, taskId: string) {
  const response = await client.jira.projects[":projectId"].tasks[
    ":taskId"
  ].access.$post({
    param: { projectId, taskId },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}
