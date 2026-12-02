import { jiraAssignees } from "./assignee-mapping";
import { jiraAdfToMarkdown } from "./jira-adf";
import { markdownToJiraAdf } from "./markdown-to-adf";
import { jiraPriorityForTask, taskPriorityForJira } from "./priority-mapping";

export const jiraIssueFields = [
  "title",
  "dueDate",
  "description",
  "priority",
  "assignee",
  "labels",
] as const;
export type JiraIssueField = (typeof jiraIssueFields)[number];

export function jiraDueDay(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

export function parseJiraDueDay(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return undefined;
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isFinite(date.getTime()) && jiraDueDay(date) === value)
    return date;
}

export function jiraValueToTaskChange(
  field: Exclude<JiraIssueField, "assignee" | "labels">,
  value: string | null,
  mapping?: unknown,
) {
  switch (field) {
    case "dueDate":
      return { dueDate: parseJiraDueDay(value) };
    case "description":
      return { description: value };
    case "title":
      return { title: value ?? undefined };
    case "priority": {
      const priority = taskPriorityForJira(mapping, value);
      return priority ? { priority } : {};
    }
  }
}

export const jiraFieldKeys = {
  title: "summary",
  dueDate: "duedate",
  description: "description",
  priority: "priority",
} as const;

export function jiraLocalField(
  task: {
    title: string;
    dueDate: Date | null;
    description: string | null;
    priority: string;
    userId: string | null;
  },
  field: Exclude<JiraIssueField, "labels">,
  mapping?: unknown,
) {
  if (field === "dueDate") return jiraDueDay(task.dueDate);
  if (field === "title") return task.title;
  if (field === "priority")
    return jiraPriorityForTask(mapping, task.priority) ?? null;
  if (field === "assignee")
    return (
      Object.entries(jiraAssignees(mapping)).find(
        ([, userId]) => userId === task.userId,
      )?.[0] ?? null
    );
  const doc = markdownToJiraAdf(task.description);
  if (!doc) return null;
  const canonical = jiraAdfToMarkdown(doc);
  if (canonical === null)
    throw new Error("Description exceeds the Jira sync limit");
  return canonical || null;
}
