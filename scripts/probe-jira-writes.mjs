import assert from "node:assert/strict";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const events = [
  "jira:issue_created",
  "jira:issue_updated",
  "jira:issue_deleted",
];
const commentEvents = ["comment_created", "comment_updated", "comment_deleted"];
const project = "SCRUM";
const propertyKey = "kaneo.phase0";

function verifySignature(header, secret) {
  try {
    const [, parts] = /^Bearer ([\w.-]+)$/i.exec(header ?? "") ?? [];
    const [head, payload, signature, extra] = (parts ?? "").split(".");
    if (!head || !payload || !signature || extra !== undefined) return false;
    if (JSON.parse(Buffer.from(head, "base64url")).alg !== "HS256")
      return false;
    const expected = createHmac("sha256", secret)
      .update(head + "." + payload)
      .digest();
    const actual = Buffer.from(signature, "base64url");
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
}

export async function probeJiraWrites({
  origin,
  clientSecret,
  boardId,
  request,
}) {
  const url = new URL(origin);
  assert(
    url.protocol === "https:" && url.href === url.origin + "/",
    "Provide a public HTTPS tunnel origin",
  );
  const run = randomBytes(8).toString("hex");
  const path = "/jira/" + randomBytes(32).toString("hex");
  const receipts = new Map();
  const seen = new Set();
  let retryIssue;
  let retryKey;
  let retryConfirmed = false;
  let webhookId;
  const issueIds = new Set();
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== path)
      return res.writeHead(404).end();
    if (!verifySignature(req.headers.authorization, clientSecret)) {
      console.log("Rejected a webhook without a valid HS256 signature.");
      return res.writeHead(401).end();
    }

    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 256 * 1024) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks));
      const id = String(body.issue?.id);
      const event = body.webhookEvent;
      if (
        body.matchedWebhookIds?.includes(webhookId) &&
        (events.includes(event) || commentEvents.includes(event)) &&
        /^\d+$/.test(id)
      ) {
        const key = req.headers["x-atlassian-webhook-identifier"];
        if (
          id === retryIssue &&
          event === events[1] &&
          key === retryKey &&
          Number(req.headers["x-atlassian-webhook-retry"]) > 0 &&
          seen.has(key)
        ) {
          retryConfirmed = true;
        }
        if (!key || !seen.has(key)) {
          if (key) seen.add(key);
          receipts.set(
            id + ":" + event,
            (receipts.get(id + ":" + event) ?? 0) + 1,
          );
          console.log("Verified signed delivery:", event);
          if (id === retryIssue && event === events[1] && key && !retryKey) {
            retryKey = key;
            console.log(
              "Sent HTTP 503 after recording the update. Waiting for Jira to retry.",
            );
            return res.writeHead(503).end();
          }
        }
      }
      return res.writeHead(200).end();
    } catch {
      return res.writeHead(400).end();
    }
  });

  const timeout = new AbortController();
  const waitFor = async (id, event) => {
    for (let attempt = 0; attempt < 90; attempt++) {
      if (receipts.has(id + ":" + event)) return;
      await delay(1_000, undefined, { signal: timeout.signal });
    }
    throw new Error("Timed out waiting for signed " + event);
  };

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(4892, "127.0.0.1", resolve);
  });
  try {
    const types = await request(
      "GET",
      "/rest/api/3/issue/createmeta/SCRUM/issuetypes",
    );
    const taskType = types.issueTypes?.find(
      (type) => type.name === "Task" && !type.subtask,
    );
    assert(
      /^\d+$/.test(taskType?.id ?? ""),
      "Scratch project has no creatable Task issue type",
    );
    const registration = await request("POST", "/rest/api/3/webhook", {
      url: url.origin + path,
      webhooks: [
        {
          jqlFilter: "project = " + project,
          events: [...events, ...commentEvents],
        },
      ],
    });
    webhookId = registration.webhookRegistrationResult?.[0]?.createdWebhookId;
    assert(
      Number.isInteger(webhookId),
      "Jira rejected the webhook registration",
    );
    console.log("Registered scratch webhook.");

    const makeIssue = (entry) => ({
      fields: {
        project: { key: project },
        issuetype: { id: taskType.id },
        summary: "Kaneo Phase 0 " + run + " " + entry,
      },
      properties: [{ key: propertyKey, value: { run, entry } }],
    });
    const result = await request("POST", "/rest/api/3/issue/bulk", {
      issueUpdates: [
        makeIssue(0),
        { ...makeIssue(1), fields: { ...makeIssue(1).fields, summary: "" } },
      ],
    });
    for (const issue of result.issues ?? []) {
      if (/^\d+$/.test(issue.id)) issueIds.add(issue.id);
    }
    assert(
      issueIds.size === 1 &&
        result.errors?.some((error) => error.failedElementNumber === 1),
      "Expected one created issue and one indexed rejection",
    );
    const [firstId] = issueIds;
    const property = await request(
      "GET",
      "/rest/api/3/issue/" + firstId + "/properties/" + propertyKey,
    );
    assert.deepEqual(property.value, { run, entry: 0 });
    const retry = await request("POST", "/rest/api/3/issue/bulk", {
      issueUpdates: [makeIssue(1)],
    });
    for (const issue of retry.issues ?? []) {
      if (/^\d+$/.test(issue.id)) issueIds.add(issue.id);
    }
    assert(
      issueIds.size === 2 && retry.issues?.length === 1,
      "Expected one new issue when retrying only the rejected entry",
    );
    const secondId = retry.issues[0].id;
    const retriedProperty = await request(
      "GET",
      "/rest/api/3/issue/" + secondId + "/properties/" + propertyKey,
    );
    assert.deepEqual(retriedProperty.value, { run, entry: 1 });
    console.log(
      "Verified mixed bulk result, both correlation properties, and retry of only the rejected entry.",
    );

    const jql = "id in (" + [...issueIds].join(",") + ")";
    const board = await request(
      "GET",
      "/rest/software/1.0/board/" +
        boardId +
        "/issue?" +
        new URLSearchParams({ jql, fields: "status", maxResults: "2" }),
    );
    assert(
      board.issues?.every((issue) => issueIds.has(issue.id)) &&
        board.issues.length === 2,
      "Both new issues were not returned by the selected board",
    );
    console.log("Both synthetic issues appeared on the selected board.");

    await waitFor(firstId, events[0]);
    await waitFor(secondId, events[0]);
    retryIssue = firstId;
    await request("PUT", "/rest/api/3/issue/" + firstId, {
      fields: { summary: "Kaneo Phase 0 " + run + " updated" },
    });
    await waitFor(firstId, events[1]);
    const renewal = await request("PUT", "/rest/api/3/webhook/refresh", {
      webhookIds: [webhookId],
    });
    assert(
      Date.parse(renewal.expirationDate) > Date.now(),
      "Jira did not return a future webhook expiration",
    );
    console.log("Verified webhook renewal.");

    const comments = "/rest/api/3/issue/" + secondId + "/comment";
    const commentBody = (text) => ({
      body: {
        version: 1,
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      },
    });
    const comment = await request(
      "POST",
      comments,
      commentBody("Kaneo Phase 0 " + run),
    );
    assert(
      /^\d+$/.test(comment.id),
      "Jira did not return a numeric comment ID",
    );
    const commentPath = comments + "/" + comment.id;
    await request(
      "PUT",
      commentPath,
      commentBody("Kaneo Phase 0 " + run + " updated"),
    );
    await request("DELETE", commentPath);
    for (const event of commentEvents) {
      try {
        await waitFor(secondId, event);
      } catch {
        console.log("Did not observe signed " + event);
      }
    }

    const issue = await request(
      "GET",
      "/rest/api/3/issue/" + secondId + "?fields=security",
    );
    console.log(
      "Synthetic issue security metadata:",
      Object.hasOwn(issue.fields ?? {}, "security") ? "returned" : "absent",
    );

    assert(retryKey, "Jira did not send an identifier for the signed update");
    const retryDeadline = Date.now() + 16 * 60_000;
    while (!retryConfirmed && Date.now() < retryDeadline) {
      await delay(1_000, undefined, { signal: timeout.signal });
    }
    assert(retryConfirmed, "Timed out waiting for Jira's webhook retry");
    assert.equal(receipts.get(firstId + ":" + events[1]), 1);
    console.log(
      "Verified Jira retried with the original identifier and the receiver recorded one receipt.",
    );

    await request("DELETE", "/rest/api/3/issue/" + firstId);
    issueIds.delete(firstId);
    await waitFor(firstId, events[2]);
  } finally {
    timeout.abort();
    const cleanup = [];
    for (const id of issueIds)
      cleanup.push(request("DELETE", "/rest/api/3/issue/" + id));
    if (webhookId !== undefined)
      cleanup.push(
        request("DELETE", "/rest/api/3/webhook", { webhookIds: [webhookId] }),
      );
    const results = await Promise.allSettled(cleanup);
    server.close();
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) {
      process.exitCode = 1;
      for (const result of failed)
        console.error("Scratch cleanup failed:", result.reason.message);
    } else if (cleanup.length) {
      console.log(
        "Removed the scratch webhook and remaining synthetic issues.",
      );
    }
  }
}
