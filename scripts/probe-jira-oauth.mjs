import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { probeJiraWrites } from "./probe-jira-writes.mjs";

const clientId = process.env.JIRA_OAUTH_CLIENT_ID;
const secretFile = process.env.JIRA_OAUTH_CLIENT_SECRET_FILE;
const siteUrl = process.env.JIRA_SCRATCH_SITE_URL;
const boardId = process.env.JIRA_SCRATCH_BOARD_ID;
const webhookOrigin = process.env.JIRA_PROBE_WEBHOOK_ORIGIN;
const callback = "http://127.0.0.1:4891/oauth/callback";

if (!clientId || !secretFile || !siteUrl || !/^\d+$/.test(boardId ?? "")) {
  console.error(
    "Set JIRA_OAUTH_CLIENT_ID, JIRA_OAUTH_CLIENT_SECRET_FILE, JIRA_SCRATCH_SITE_URL, and JIRA_SCRATCH_BOARD_ID.",
  );
  console.error(`Register this OAuth callback with Atlassian: ${callback}`);
  process.exit(1);
}

const clientSecret = readFileSync(secretFile, "utf8").trim();
assert(clientSecret, "OAuth client secret file is empty");
const site = new URL(siteUrl).origin;
assert(site.startsWith("https://"), "Use an HTTPS Jira Cloud site");

async function fetchJson(label, url, options) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(`${label} returned HTTP ${response.status}`);
  return response.json().catch(() => {
    throw new Error(`${label} returned invalid JSON`);
  });
}

function exchange(grant) {
  return fetchJson(
    "OAuth token exchange",
    "https://auth.atlassian.com/oauth/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...grant,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    },
  );
}

function jiraRead(label, path, accessToken) {
  return fetchJson(label, `https://api.atlassian.com${path}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });
}

async function probe(code) {
  const tokens = await exchange({
    grant_type: "authorization_code",
    code,
    redirect_uri: callback,
  });
  assert(
    tokens.access_token && tokens.refresh_token,
    "OAuth token response lacked access or refresh token",
  );
  const sites = await jiraRead(
    "Accessible resources",
    "/oauth/token/accessible-resources",
    tokens.access_token,
  );
  const resource = sites.find(({ url }) => url.replace(/\/$/, "") === site);
  assert(
    resource?.id,
    "The OAuth grant does not include the configured scratch site",
  );

  const jira = `/ex/jira/${encodeURIComponent(resource.id)}`;
  const board = await jiraRead(
    "Board lookup",
    `${jira}/rest/agile/1.0/board/${boardId}`,
    tokens.access_token,
  );
  assert(String(board.id) === boardId, "Jira returned a different board");

  const refreshed = await exchange({
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  assert(
    refreshed.access_token && refreshed.refresh_token,
    "Refresh response lacked access or refresh token",
  );
  assert(
    refreshed.refresh_token !== tokens.refresh_token,
    "Refresh token did not rotate",
  );
  const page = await jiraRead(
    "Board issue listing",
    `${jira}/rest/software/1.0/board/${boardId}/issue?maxResults=1&fields=status`,
    refreshed.access_token,
  );
  assert(Array.isArray(page.issues), "Jira did not return a board issue page");
  console.log(
    `Verified OAuth grant, Jira board access, and refresh rotation. First page returned ${page.issues.length} issues.`,
  );
  if (webhookOrigin) {
    await probeJiraWrites({
      origin: webhookOrigin,
      clientSecret,
      boardId,
      request: async (method, path, body) => {
        const response = await fetch(
          `https://api.atlassian.com${jira}${path}`,
          {
            method,
            headers: {
              Authorization: `Bearer ${refreshed.access_token}`,
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            redirect: "error",
            signal: AbortSignal.timeout(20_000),
          },
        );
        if (!response.ok)
          throw new Error(`${method} ${path} returned HTTP ${response.status}`);
        const result = await response.text();
        return result ? JSON.parse(result) : undefined;
      },
    });
  }
}

const state = randomBytes(32).toString("base64url");
const authorization = new URL("https://auth.atlassian.com/authorize");
authorization.search = new URLSearchParams({
  audience: "api.atlassian.com",
  client_id: clientId,
  scope: [
    "offline_access read:board-scope:jira-software read:issue-details:jira",
    ...(webhookOrigin
      ? ["read:jira-work write:jira-work manage:jira-webhook"]
      : []),
  ].join(" "),
  redirect_uri: callback,
  state,
  response_type: "code",
  prompt: "consent",
});

let used = false;
const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  const url = new URL(request.url, callback);
  if (request.method !== "GET" || url.pathname !== "/oauth/callback") {
    response.writeHead(404).end();
    return;
  }
  const code = url.searchParams.get("code");
  if (used || url.searchParams.get("state") !== state || !code) {
    response.writeHead(400).end("Invalid or expired OAuth callback.");
    return;
  }
  used = true;
  server.close();
  try {
    await probe(code);
    response
      .writeHead(200)
      .end("Jira OAuth probe passed. You can close this tab.");
  } catch (error) {
    process.exitCode = 1;
    console.error(
      error instanceof Error ? error.message : "Jira OAuth probe failed",
    );
    response
      .writeHead(502)
      .end("Jira OAuth probe failed. See terminal output.");
  }
});

server.listen(4891, "127.0.0.1", () =>
  console.log(
    `Open this URL to authorize the scratch Jira site:\n${authorization}`,
  ),
);
setTimeout(() => {
  if (used) return;
  process.exitCode = 1;
  console.error("Timed out waiting for the OAuth callback.");
  server.close();
}, 5 * 60_000).unref();
