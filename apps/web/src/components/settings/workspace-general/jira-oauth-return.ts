const storageKey = "kaneo:jira-oauth";

export function rememberJiraOAuthAttempt(workspaceId: string, siteUrl: string) {
  sessionStorage.setItem(storageKey, JSON.stringify({ workspaceId, siteUrl }));
}

let pendingReturn: ReturnType<typeof readReturn> = null;

export function captureJiraOAuthReturn() {
  if (
    window.location.pathname.endsWith("/dashboard/settings/workspace/general")
  ) {
    pendingReturn = readReturn();
  }
}

function readReturn() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code && !state && !url.searchParams.has("error")) return null;

  for (const key of ["code", "state", "error", "error_description"]) {
    url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url);
  return { code, state };
}

export function takeJiraOAuthReturn(workspaceId: string) {
  const returned = pendingReturn ?? readReturn();
  pendingReturn = null;
  if (!returned) return null;
  const { code, state } = returned;
  try {
    const attempt = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    sessionStorage.removeItem(storageKey);
    if (
      attempt?.workspaceId === workspaceId &&
      typeof attempt.siteUrl === "string" &&
      code &&
      state
    ) {
      return { code, state, siteUrl: attempt.siteUrl };
    }
  } catch {
    // Disabled session storage invalidates the browser-side attempt.
  }
  return false;
}
