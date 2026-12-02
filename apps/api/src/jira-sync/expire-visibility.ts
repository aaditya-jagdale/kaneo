import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import db, { schema } from "../database";
import { publishEvent } from "../events";
import { jiraVisibilityCutoff } from "./task-visibility";

const link = schema.jiraIssueLinkTable;
const commentLink = schema.jiraCommentLinkTable;
const pairing = schema.jiraProjectSyncTable;

export async function expireJiraVisibility() {
  const expired = await db.transaction(async (tx) => {
    const candidates = await tx
      .select({
        id: link.id,
        taskId: link.taskId,
        projectId: pairing.projectId,
      })
      .from(link)
      .innerJoin(pairing, eq(pairing.id, link.projectSyncId))
      .where(
        and(
          eq(link.visibility, "ok"),
          lte(link.verifiedAt, jiraVisibilityCutoff),
        ),
      )
      .orderBy(asc(link.verifiedAt), asc(link.id))
      .limit(100)
      .for("update", { of: link, skipLocked: true });

    if (candidates.length) {
      await tx
        .update(link)
        .set({ visibility: "unknown" })
        .where(
          inArray(
            link.id,
            candidates.map(({ id }) => id),
          ),
        );
    }
    return candidates;
  });

  const projects = new Map<string, string[]>();
  for (const { projectId, taskId } of expired) {
    const ids = projects.get(projectId) ?? [];
    ids.push(taskId);
    projects.set(projectId, ids);
  }
  for (const [projectId, hiddenTaskIds] of projects) {
    await publishEvent("jira.visibility_expired", { projectId, hiddenTaskIds });
  }

  const expiredComments = await db.transaction(async (tx) => {
    const candidates = await tx
      .select({
        id: commentLink.id,
        taskId: link.taskId,
        projectId: pairing.projectId,
      })
      .from(commentLink)
      .innerJoin(link, eq(link.id, commentLink.issueLinkId))
      .innerJoin(pairing, eq(pairing.id, link.projectSyncId))
      .where(
        and(
          eq(commentLink.origin, "jira"),
          eq(commentLink.visibility, "ok"),
          or(
            isNull(commentLink.verifiedAt),
            lte(commentLink.verifiedAt, jiraVisibilityCutoff),
          ),
        ),
      )
      .orderBy(asc(commentLink.verifiedAt), asc(commentLink.id))
      .limit(100)
      .for("update", { of: commentLink, skipLocked: true });
    if (candidates.length)
      await tx
        .update(commentLink)
        .set({ visibility: "unknown" })
        .where(
          inArray(
            commentLink.id,
            candidates.map(({ id }) => id),
          ),
        );
    return candidates;
  });
  const invalidatedTasks = new Set<string>();
  for (const { taskId, projectId } of expiredComments) {
    if (invalidatedTasks.has(taskId)) continue;
    invalidatedTasks.add(taskId);
    await publishEvent("comment.updated", {
      projectId,
      taskId,
      origin: "jira",
    });
  }
  return expired.length;
}
