import { afterEach, expect, it } from "vite-plus/test";
import {
  rememberJiraOAuthAttempt,
  takeJiraOAuthReturn,
} from "./jira-oauth-return";

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("consumes the matching workspace's return once and scrubs callback arguments", () => {
  rememberJiraOAuthAttempt("workspace", "https://sandbox.atlassian.net");
  window.history.replaceState(null, "", "/?code=secret&state=state&keep=1");
  expect(takeJiraOAuthReturn("workspace")).toEqual({
    code: "secret",
    state: "state",
    siteUrl: "https://sandbox.atlassian.net",
  });
  expect(window.location.search).toBe("?keep=1");
  expect(takeJiraOAuthReturn("workspace")).toBeNull();
  rememberJiraOAuthAttempt("workspace", "https://sandbox.atlassian.net");
  window.history.replaceState(null, "", "/?code=secret&state=state");
  expect(takeJiraOAuthReturn("other")).toBe(false);
  expect(window.location.search).toBe("");
});
