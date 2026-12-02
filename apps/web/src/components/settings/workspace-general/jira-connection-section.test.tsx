import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vite-plus/test";
import { JiraConnectionSection } from "./jira-connection-section";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/fetchers/jira/workspace-connection", () => ({
  listWorkspaceJiraConnections: async () => [
    {
      id: "jira-connection",
      siteUrl: "https://sandbox.atlassian.net",
      state: "active",
    },
  ],
}));

it("shows the connected Jira site with its settings collapsed", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraConnectionSection workspaceId="workspace" />
    </QueryClientProvider>,
  );

  const configure = await screen.findByRole("button", {
    name: "settings:projectIntegrations.configure",
  });
  expect(screen.getByText("https://sandbox.atlassian.net")).toBeVisible();
  expect(
    screen.getByText("settings:projectIntegrations.statusConnected"),
  ).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();

  fireEvent.click(configure);
  expect(
    screen.getByRole("textbox", { name: "settings:jira.siteLabel" }),
  ).toBeVisible();
});
