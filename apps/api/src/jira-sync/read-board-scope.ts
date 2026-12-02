import { createHash } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { jiraProjectSyncTable } from "../database/schema";
import { readBoundedJson } from "../utils/outbound-request";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import { jiraBoardProjectsSchema } from "./board-destinations";

const externalId = z.string().regex(/^[1-9]\d{0,19}$/);
const configuration = z.object({
  id: z.number().int().positive(),
  filter: z.object({ id: externalId }),
  subQuery: z.object({ query: z.string() }).optional(),
  columnConfig: z.object({
    columns: z.array(
      z.object({
        name: z.string().max(255).optional(),
        statuses: z.array(z.object({ id: externalId })),
      }),
    ),
  }),
});
export const jiraScopeHash = z.string().regex(/^[a-f0-9]{64}$/);

export async function readJiraBoardScope(
  target: Pick<
    typeof jiraProjectSyncTable.$inferSelect,
    "id" | "cloudId" | "jiraBoardId" | "jiraProjectId" | "issueTypeId"
  >,
  accessToken: string,
) {
  const { id, cloudId, jiraBoardId, jiraProjectId, issueTypeId } = target;
  const base =
    "https://api.atlassian.com/ex/jira/" + encodeURIComponent(cloudId);
  const board = "/rest/agile/1.0/board/" + externalId.parse(jiraBoardId);
  async function read<T>(path: string, schema: z.ZodType<T>) {
    try {
      const response = await withoutOutboundTelemetry(() =>
        fetch(base + path, {
          headers: {
            Authorization: "Bearer " + accessToken,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        }),
      );
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if ([401, 403, 404].includes(response.status))
          throw new HTTPException(403, {
            message: "Jira board scope is inaccessible",
          });
        throw new Error();
      }
      return schema.parse(await readBoundedJson(response, 256 * 1024));
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      throw new HTTPException(502, {
        message: "Jira board scope could not be verified",
      });
    }
  }
  const [config, projects] = await Promise.all([
    read(board + "/configuration", configuration),
    read(board + "/project/full", jiraBoardProjectsSchema),
  ]);
  const projectIds = [...new Set(projects.map((project) => project.id))].sort();
  if (String(config.id) !== jiraBoardId || !projectIds.includes(jiraProjectId))
    throw new HTTPException(409, { message: "Jira board scope changed" });
  const filter = await read(
    "/rest/api/3/filter/" + config.filter.id,
    z.object({ id: externalId, jql: z.string().min(1) }),
  );
  if (filter.id !== config.filter.id)
    throw new HTTPException(409, { message: "Jira board filter changed" });
  const statuses = config.columnConfig.columns.map(({ statuses }) =>
    statuses.map((status) => status.id).sort(),
  );
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        id,
        cloudId,
        jiraBoardId,
        jiraProjectId,
        issueTypeId,
        projectIds,
        filter.id,
        filter.jql,
        config.subQuery?.query ?? null,
        statuses,
      ]),
    )
    .digest("hex");
  const jiraStatuses = [
    ...new Map(
      config.columnConfig.columns.flatMap((column) =>
        column.statuses.map(
          ({ id }) => [id, { id, columnName: column.name ?? null }] as const,
        ),
      ),
    ).values(),
  ];
  return { hash, projectIds, jiraStatuses };
}
