import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { HttpError } from "@/lib/http-error";
import { JiraProjectPairingForm } from "./jira-project-pairing-form";
import { JiraProjectPairingSection } from "./jira-project-pairing-section";

const reserve = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock("@/fetchers/jira/project-pairing", () => ({
  getJiraProjectPairing: async () => null,
  listJiraBoards: async () => ({
    boards: [{ id: 1, name: "Sprint board" }],
    nextStartAt: null,
  }),
  listJiraDestinations: async (
    _workspace: string,
    _connection: string,
    _board: string,
    project?: string,
  ) => ({
    projects: [{ id: "10", name: "Scrum project" }],
    issueTypes: project ? [{ id: "20", name: "Task" }] : [],
  }),
  reserveJiraProjectPairing: reserve,
}));
vi.mock("@/fetchers/jira/workspace-connection", () => ({
  listWorkspaceJiraConnections: async () => [
    {
      id: "connection",
      siteUrl: "https://sandbox.atlassian.net",
      state: "active",
    },
  ],
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("./jira-choice", () => ({
  JiraChoice: ({
    label,
    value,
    setValue,
    items,
  }: {
    label: string;
    value: string | null;
    setValue: (value: string) => void;
    items: { label: string; value: string }[];
  }) => (
    <select
      aria-label={label}
      value={value ?? ""}
      onChange={(event) => setValue(event.target.value)}
    >
      <option value="" />
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

afterEach(cleanup);

it("shows the provider conflict before loading the pairing form", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraProjectPairingSection
        hasActiveIssueProvider
        workspaceId="workspace"
        projectId="kaneo-project"
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "settings:projectIntegrations.connect",
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "settings:jira.pairing.providerConflict",
  );
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("reserves a pairing only after choosing an authorized site and its Jira destination", async () => {
  const onPaired = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <JiraProjectPairingForm
        workspaceId="workspace"
        projectId="kaneo-project"
        onPaired={onPaired}
      />
    </QueryClientProvider>,
  );
  const submit = await screen.findByRole("button", {
    name: "settings:jira.pairing.reserve",
  });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  const choose = async (label: string, option: string, value: string) => {
    await screen.findByRole("option", { name: option });
    fireEvent.change(screen.getByRole("combobox", { name: label }), {
      target: { value },
    });
  };
  await choose(
    "settings:jira.siteLabel",
    "https://sandbox.atlassian.net",
    "connection",
  );
  await choose("settings:jira.pairing.board", "Sprint board", "1");
  await choose("settings:jira.pairing.project", "Scrum project", "10");
  await choose("settings:jira.pairing.issueType", "Task", "20");
  reserve.mockRejectedValueOnce(
    new HttpError(409, "Provider conflict", {
      code: "ISSUE_PROVIDER_CONFLICT",
    }),
  );
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "settings:jira.pairing.providerConflict",
  );
  expect(onPaired).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(onPaired).toHaveBeenCalledOnce());
  expect(reserve).toHaveBeenCalledWith("kaneo-project", {
    connectionId: "connection",
    jiraBoardId: "1",
    jiraProjectId: "10",
    issueTypeId: "20",
  });
});

it("creates and pairs a board with only a project key when one Jira site is connected", async () => {
  const onPaired = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraProjectPairingForm
        workspaceId="workspace"
        projectId="kaneo-project"
        onPaired={onPaired}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "settings:jira.pairing.newBoard",
    }),
  );
  const create = screen.getByRole("button", {
    name: "settings:jira.pairing.createBoard",
  });
  expect(create).toBeDisabled();
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.change(
    screen.getByRole("textbox", { name: "settings:jira.pairing.projectKey" }),
    {
      target: { value: "SCRUM" },
    },
  );
  fireEvent.click(create);
  await waitFor(() => expect(onPaired).toHaveBeenCalledOnce());
  expect(reserve).toHaveBeenLastCalledWith("kaneo-project", {
    connectionId: "connection",
    projectKey: "SCRUM",
  });
});
