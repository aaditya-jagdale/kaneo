import { createHmac } from "node:crypto";
import { canonicalJiraLabels, jiraLabelsFromKaneo } from "./label-names";
import { jiraDueDay, type JiraIssueField } from "./issue-fields";

export function fingerprintJiraCreateFields(
  secret: string,
  operationId: string,
  task: {
    title: string;
    dueDate: Date | null;
    description: string | null;
    priority: string;
    userId: string | null;
    labels: string[];
  },
): Record<JiraIssueField, string> {
  const hash = (field: JiraIssueField, value: string | null) =>
    createHmac("sha256", secret)
      .update(JSON.stringify([operationId, field, value]))
      .digest("hex");
  return {
    title: hash("title", task.title),
    dueDate: hash("dueDate", jiraDueDay(task.dueDate)),
    description: hash("description", task.description),
    labels: hash(
      "labels",
      canonicalJiraLabels(jiraLabelsFromKaneo(task.labels)),
    ),
    assignee: hash("assignee", task.userId),
    priority: hash("priority", task.priority),
  };
}
