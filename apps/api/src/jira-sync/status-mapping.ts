import { z } from "zod";

export const jiraStatusMapping = z
  .record(z.string().regex(/^[1-9]\d{0,19}$/), z.string().min(1).max(64))
  .refine(
    (mapping) => {
      const columns = Object.values(mapping);
      return columns.length <= 200 && new Set(columns).size === columns.length;
    },
    { message: "Each Jira status must use a different Kaneo column" },
  );

export function jiraMappedColumn(mapping: unknown, statusId: string) {
  const result = jiraStatusMapping.safeParse(mapping);
  return result.success ? result.data[statusId] : undefined;
}

export function jiraMappedStatus(mapping: unknown, columnId: string | null) {
  const result = jiraStatusMapping.safeParse(mapping);
  return result.success && columnId
    ? Object.entries(result.data).find(([, mapped]) => mapped === columnId)?.[0]
    : undefined;
}
