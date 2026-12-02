import { expect, it, vi } from "vite-plus/test";
import {
  exchangeJiraGrant,
  jiraAuthorizationUrl,
  jiraOAuthCallbackUrl,
  listJiraAuthorizedSites,
} from "../../apps/api/src/jira-sync/oauth-client";

it("allows a same-origin loopback callback only outside production", () => {
  const loopback = "http://localhost:5173";
  const path = "/dashboard/settings/workspace/general";
  vi.stubEnv("KANEO_CLIENT_URL", loopback);
  vi.stubEnv("JIRA_OAUTH_CALLBACK_URL", loopback + path);
  try {
    vi.stubEnv("NODE_ENV", "development");
    expect(jiraOAuthCallbackUrl()).toBe(loopback + path);
    vi.stubEnv("JIRA_OAUTH_CALLBACK_URL", "http://127.0.0.1:5173" + path);
    expect(jiraOAuthCallbackUrl).toThrow("Jira OAuth callback is unavailable");
    vi.stubEnv("KANEO_CLIENT_URL", "http://kaneo.example");
    vi.stubEnv("JIRA_OAUTH_CALLBACK_URL", "http://kaneo.example" + path);
    expect(jiraOAuthCallbackUrl).toThrow("Jira OAuth callback is unavailable");
    vi.stubEnv("KANEO_CLIENT_URL", loopback);
    vi.stubEnv("JIRA_OAUTH_CALLBACK_URL", loopback + path);
    vi.stubEnv("NODE_ENV", "production");
    expect(jiraOAuthCallbackUrl).toThrow("Jira OAuth callback is unavailable");
    vi.stubEnv("JIRA_OAUTH_CALLBACK_URL", "https://kaneo.example" + path);
    expect(jiraOAuthCallbackUrl()).toBe("https://kaneo.example" + path);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("exchanges grants and discovers sites only through Atlassian, without surfacing remote credential errors", async () => {
  vi.stubEnv("JIRA_OAUTH_CLIENT_ID", "client");
  vi.stubEnv("JIRA_OAUTH_CLIENT_SECRET", "secret");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        access_token: "access",
        refresh_token: "rotated",
        expires_in: 3600,
      }),
    )
    .mockResolvedValueOnce(
      Response.json([
        {
          id: "9de19139-014f-4cac-a1ec-69de8d90b2a5",
          name: "Sandbox",
          url: "https://sandbox.atlassian.net",
          scopes: [],
        },
      ]),
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: "invalid_grant", error_description: "private credential" },
        { status: 403 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  try {
    const url = new URL(
      jiraAuthorizationUrl("https://kaneo.example/callback", "one-time-state"),
    );
    expect(url.origin).toBe("https://auth.atlassian.com");
    expect(url.searchParams.get("state")).toBe("one-time-state");
    expect(url.searchParams.get("scope")).toContain("offline_access");
    const refreshed = await exchangeJiraGrant({
      grant_type: "refresh_token",
      refresh_token: "old",
    });
    expect(refreshed.refresh_token).toBe("rotated");
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "https://auth.atlassian.com/oauth/token",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      refresh_token: "old",
      client_secret: "secret",
    });
    expect(await listJiraAuthorizedSites(refreshed.access_token)).toMatchObject(
      [{ url: "https://sandbox.atlassian.net" }],
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "https://api.atlassian.com/oauth/token/accessible-resources",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer access" }),
      }),
    );
    await expect(
      exchangeJiraGrant({ grant_type: "refresh_token", refresh_token: "old" }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Jira authorization has expired",
    });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
