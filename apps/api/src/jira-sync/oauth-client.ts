import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { resolveFileSecret } from "../utils/file-secret";
import { withoutOutboundTelemetry } from "../utils/sensitive-outbound";

const authorizationOrigin = "https://auth.atlassian.com";
const apiOrigin = "https://api.atlassian.com";
const scopes = [
  "offline_access",
  "read:jira-work",
  "read:jira-user",
  "write:jira-work",
  "manage:jira-webhook",
  "read:board-scope:jira-software",
  "write:board-scope:jira-software",
  "read:board-scope.admin:jira-software",
  "read:issue-details:jira",
  "read:project:jira",
];

const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});
const sites = z.array(
  z.object({
    id: z.string().uuid(),
    name: z.string(),
    url: z.url().refine((url) => new URL(url).protocol === "https:"),
    scopes: z.array(z.string()),
  }),
);

function clientId() {
  const id = process.env.JIRA_OAUTH_CLIENT_ID?.trim();
  if (!id)
    throw new HTTPException(503, { message: "Jira OAuth is unavailable" });
  return id;
}

export function jiraOAuthCallbackUrl() {
  const value = process.env.JIRA_OAUTH_CALLBACK_URL;
  const url = value && URL.canParse(value) ? new URL(value) : null;
  const localWebUrl = process.env.KANEO_CLIENT_URL ?? "http://localhost:5173";
  const localDevCallback =
    process.env.NODE_ENV !== "production" &&
    url?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    URL.canParse(localWebUrl) &&
    url.origin === new URL(localWebUrl).origin;
  if (
    !url ||
    (url.protocol !== "https:" && !localDevCallback) ||
    !url.pathname.endsWith("/dashboard/settings/workspace/general") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new HTTPException(503, {
      message: "Jira OAuth callback is unavailable",
    });
  }
  return url.href;
}

export function jiraAuthorizationUrl(callbackUrl: string, state: string) {
  const url = new URL("/authorize", authorizationOrigin);
  url.search = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: clientId(),
    scope: scopes.join(" "),
    redirect_uri: callbackUrl,
    state,
    response_type: "code",
    prompt: "consent",
  }).toString();
  return url.toString();
}

async function jiraOAuthRequest<T>(
  url: string,
  parser: z.ZodType<T>,
  init: RequestInit,
) {
  try {
    const response = await withoutOutboundTelemetry(() =>
      fetch(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      if (
        payload?.error === "invalid_grant" &&
        (response.status === 400 || response.status === 403)
      ) {
        throw new HTTPException(409, {
          message: "Jira authorization has expired",
        });
      }
      throw new HTTPException(502, { message: "Jira OAuth request failed" });
    }
    return parser.parse(await response.json());
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(502, {
      message: "Invalid or unavailable Jira OAuth response",
    });
  }
}

export function exchangeJiraGrant(
  grant:
    | { grant_type: "authorization_code"; code: string; redirect_uri: string }
    | { grant_type: "refresh_token"; refresh_token: string },
) {
  const clientSecret = resolveFileSecret("JIRA_OAUTH_CLIENT_SECRET");
  if (!clientSecret)
    throw new HTTPException(503, { message: "Jira OAuth is unavailable" });

  return jiraOAuthRequest(authorizationOrigin + "/oauth/token", tokens, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      ...grant,
      client_id: clientId(),
      client_secret: clientSecret,
    }),
  });
}

export function listJiraAuthorizedSites(accessToken: string) {
  return jiraOAuthRequest(
    apiOrigin + "/oauth/token/accessible-resources",
    sites,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    },
  );
}

export function readJiraConnectedAccount(cloudId: string, accessToken: string) {
  return jiraOAuthRequest(
    apiOrigin +
      "/ex/jira/" +
      encodeURIComponent(cloudId) +
      "/rest/api/3/myself",
    z.object({ accountId: z.string().min(1).max(256) }),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    },
  );
}
