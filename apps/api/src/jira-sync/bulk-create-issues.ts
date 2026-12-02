import { z } from "zod";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";
import type { markdownToJiraAdf } from "./markdown-to-adf";

import {
  jiraCorrelationPropertyKey as propertyKey,
  jiraCreateMarker,
} from "./issue-create-correlation";
const jiraId = z.string().regex(/^[1-9]\d{0,19}$/);
const responseSchema = z.object({
  issues: z.array(z.object({ id: jiraId })).default([]),
  errors: z
    .array(z.object({ failedElementNumber: z.number().int().nonnegative() }))
    .default([]),
});
const propertySchema = z.object({
  value: z.object({
    pairingId: z.string(),
    attemptId: z.string(),
    correlationId: z.string(),
    signature: z.string(),
  }),
});

type Entry = {
  taskId: string;
  title: string;
  dueDate?: string | null;
  priorityId?: string;
  assigneeId?: string;
  labels?: string[];
  description?: ReturnType<typeof markdownToJiraAdf>;
  attemptId: string;
  correlationId: string;
};
type Outcome =
  | { taskId: string; state: "confirmed"; jiraIssueId: string }
  | { taskId: string; state: "rejected" | "unknown" };

export async function bulkCreateJiraIssues(input: {
  cloudId: string;
  pairingId: string;
  projectId: string;
  issueTypeId: string;
  accessToken: string;
  correlationSecret: string;
  entries: Entry[];
}): Promise<{ outcomes: Outcome[]; unassignedIssueIds: string[] }> {
  const {
    entries,
    cloudId,
    pairingId,
    projectId,
    issueTypeId,
    accessToken,
    correlationSecret,
  } = input;
  if (
    entries.length < 1 ||
    entries.length > 50 ||
    new Set(entries.map(({ taskId }) => taskId)).size !== entries.length ||
    new Set(entries.map(({ attemptId }) => attemptId)).size !==
      entries.length ||
    new Set(entries.map(({ correlationId }) => correlationId)).size !==
      entries.length ||
    !jiraId.safeParse(projectId).success ||
    !jiraId.safeParse(issueTypeId).success ||
    !correlationSecret
  )
    throw new Error("Invalid Jira bulk create input");

  const base =
    "https://api.atlassian.com/ex/jira/" +
    encodeURIComponent(cloudId) +
    "/rest/api/3/issue/";
  const signal = AbortSignal.timeout(25_000);
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const properties = new Map(
    entries.map(({ attemptId, correlationId }) => [
      attemptId,
      jiraCreateMarker(
        correlationSecret,
        { cloudId, projectId, pairingId },
        attemptId,
        correlationId,
      ),
    ]),
  );

  async function request(path: string, init?: RequestInit) {
    const response = await withoutOutboundTelemetry(() =>
      fetch(base + path, {
        ...init,
        headers,
        signal,
        redirect: "error",
      }),
    );
    if (!response.ok) throw new Error("Jira bulk request failed");
    return response.json();
  }

  const unknown = () => ({
    outcomes: entries.map(({ taskId }) => ({
      taskId,
      state: "unknown" as const,
    })),
    unassignedIssueIds: [],
  });
  let batch: z.infer<typeof responseSchema>;
  try {
    batch = responseSchema.parse(
      await request("bulk", {
        method: "POST",
        body: JSON.stringify({
          issueUpdates: entries.map((entry) => ({
            fields: {
              project: { id: projectId },
              issuetype: { id: issueTypeId },
              summary: entry.title,
              ...(entry.dueDate && { duedate: entry.dueDate }),
              ...(entry.assigneeId && {
                assignee: { accountId: entry.assigneeId },
              }),
              ...(entry.priorityId && { priority: { id: entry.priorityId } }),
              ...(entry.labels?.length && { labels: entry.labels }),
              ...(entry.description && { description: entry.description }),
            },
            properties: [
              { key: propertyKey, value: properties.get(entry.attemptId) },
            ],
          })),
        }),
      }),
    );
  } catch {
    return unknown();
  }

  const candidateIds = [...new Set(batch.issues.map(({ id }) => id))];
  const matches = new Map<string, string[]>();
  for (let offset = 0; offset < candidateIds.length; offset += 5) {
    await Promise.all(
      candidateIds.slice(offset, offset + 5).map(async (id) => {
        try {
          const { value } = propertySchema.parse(
            await request(id + "/properties/" + propertyKey),
          );
          const expected = properties.get(value.attemptId);
          if (
            !expected ||
            value.pairingId !== expected.pairingId ||
            value.correlationId !== expected.correlationId ||
            value.signature !== expected.signature
          )
            return;
          const found = matches.get(value.attemptId) ?? [];
          found.push(id);
          matches.set(value.attemptId, found);
        } catch {
          // Keep known Jira IDs for reconciliation even if the property read failed.
        }
      }),
    );
  }

  const rejected = new Set(
    batch.errors.map(({ failedElementNumber }) => failedElementNumber),
  );
  const assigned = new Set<string>();
  const outcomes = entries.map(({ taskId, attemptId }, index): Outcome => {
    const ids = matches.get(attemptId) ?? [];
    if (ids.length === 1 && !rejected.has(index)) {
      const [jiraIssueId] = ids;
      assigned.add(jiraIssueId!);
      return { taskId, state: "confirmed", jiraIssueId: jiraIssueId! };
    }
    return {
      taskId,
      state: ids.length === 0 && rejected.has(index) ? "rejected" : "unknown",
    };
  });
  return {
    outcomes,
    unassignedIssueIds: candidateIds.filter((id) => !assigned.has(id)),
  };
}
