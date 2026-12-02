import { z } from "zod";
import { VALID_PRIORITIES } from "../task/validate-task-fields";

export const kaneoPriorities = z.enum(VALID_PRIORITIES);
export const jiraPriorityMapping = z
  .record(z.string().regex(/^[1-9]\d{0,19}$/), kaneoPriorities)
  .refine(
    (entries) => {
      const values = Object.values(entries);
      return new Set(values).size === values.length;
    },
    { message: "Each Jira priority must use a different Kaneo priority" },
  );

function priorities(fieldMapping: unknown) {
  return z
    .object({ priority: jiraPriorityMapping.optional() })
    .safeParse(fieldMapping).data?.priority;
}

export function jiraPriorityForTask(
  fieldMapping: unknown,
  taskPriority: string | undefined,
) {
  const mapping = priorities(fieldMapping);
  return (
    mapping &&
    Object.entries(mapping).find(
      ([, priority]) => priority === taskPriority,
    )?.[0]
  );
}

export function taskPriorityForJira(
  fieldMapping: unknown,
  jiraPriorityId: string | null | undefined,
) {
  return jiraPriorityId
    ? priorities(fieldMapping)?.[jiraPriorityId]
    : undefined;
}
