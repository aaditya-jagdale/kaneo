import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { releaseIssueProvider } from "../../integrations/issue-provider-ownership";
import { integrationTable } from "../../database/schema";

async function deleteGitlabIntegration(projectId: string) {
  const integration = await db.query.integrationTable.findFirst({
    where: and(
      eq(integrationTable.projectId, projectId),
      eq(integrationTable.type, "gitlab"),
    ),
  });

  if (!integration) {
    throw new HTTPException(404, { message: "GitLab integration not found" });
  }

  await db.transaction(async (tx) => {
    await releaseIssueProvider(tx, projectId, "gitlab");
    await tx
      .delete(integrationTable)
      .where(eq(integrationTable.id, integration.id));
  });

  return { success: true, message: "GitLab integration deleted" };
}

export default deleteGitlabIntegration;
