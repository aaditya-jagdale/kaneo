import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { JiraBootstrapApproval } from "./jira-bootstrap-approval";
import { JiraProjectPairingSection } from "./jira-project-pairing-section";

vi.mock("./jira-pairing-health", () => ({ JiraPairingHealth: () => null }));
vi.mock("./jira-pairing-reviews", () => ({ JiraPairingReviews: () => null }));

const approve = vi.hoisted(() => vi.fn().mockResolvedValue({ queued: true }));
vi.mock("@/fetchers/jira/project-pairing", () => ({
  getJiraProjectPairing: async () => ({
    id: "pairing",
    state: "bootstrapping",
  }),
  previewJiraProjectBootstrap: async (projectId: string) => ({
    issues: [{ id: "100", key: "SCRUM-1", title: "Jira candidate" }],
    tasks: [{ id: "task", title: "Kaneo candidate" }],
    nextPageToken: null,
    nextTaskId: null,
    scopeHash: "preview-scope",
    jiraStatuses: [{ id: "301", columnName: "In progress" }],
    kaneoColumns: [{ id: "working", name: "Working" }],
    jiraPriorities: [{ id: "41", name: "Critical" }],
    kaneoPriorities: ["urgent"],
    ...(projectId === "resume-project" && {
      savedStatusMapping: { "301": "working" },
      savedPriorityMapping: { "41": "urgent" },
    }),
  }),
  approveJiraProjectBootstrap: approve,
}));
vi.mock("@/hooks/queries/workspace-users/use-get-project-members", () => ({
  default: () => ({ data: [{ id: "kaneo-user", name: "Test member" }] }),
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
    value: string;
    setValue: (value: string) => void;
    items: { label: string; value: string }[];
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => setValue(event.target.value)}
    >
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));
afterEach(cleanup);

it("keeps mapping edits after Done and requires both audience approvals to save", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraProjectPairingSection
        projectId="project"
        workspaceId="workspace"
        hasActiveIssueProvider={false}
      />
    </QueryClientProvider>,
  );
  const open = () =>
    screen.findByRole("button", {
      name: "settings:projectIntegrations.configure",
    });
  fireEvent.click(await open());
  expect(await screen.findByText("Jira candidate")).toBeTruthy();
  expect(screen.getByText("Kaneo candidate")).toBeTruthy();
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: "settings:jira.bootstrap.approve",
  });
  expect(button.disabled).toBe(true);
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "settings:jira.bootstrap.kaneoAudience",
    }),
  );
  expect(button.disabled).toBe(true);
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "settings:jira.bootstrap.jiraAudience",
    }),
  );
  expect(button.disabled).toBe(false);
  expect(screen.queryByRole("combobox")).toBeNull();
  for (const name of ["statusMapping", "priorityMapping", "assigneeMapping"]) {
    fireEvent.click(
      screen.getByRole("button", { name: `settings:jira.bootstrap.${name}` }),
    );
  }
  const status = screen.getByRole("combobox", {
    name: "In progress",
  });
  fireEvent.change(status, { target: { value: "working" } });
  fireEvent.change(status, { target: { value: "" } });
  expect((status as HTMLSelectElement).value).toBe("");
  fireEvent.change(status, { target: { value: "working" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Critical" }), {
    target: { value: "urgent" },
  });
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "settings:jira.bootstrap.jiraAccountId",
    }),
    { target: { value: "jira-user" } },
  );
  fireEvent.change(
    screen.getByRole("combobox", {
      name: "settings:jira.bootstrap.kaneoMember",
    }),
    { target: { value: "kaneo-user" } },
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "settings:jira.bootstrap.addAssigneeMapping",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "settings:projectIntegrations.done",
    }),
  );
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  fireEvent.click(await open());
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", { name: "In progress" })
      .value,
  ).toBe("working");
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", { name: "Critical" }).value,
  ).toBe("urgent");
  fireEvent.click(button);
  await waitFor(() =>
    expect(approve).toHaveBeenCalledWith(
      "project",
      "pairing",
      "preview-scope",
      { "301": "working" },
      { "41": "urgent" },
      { "jira-user": "kaneo-user" },
    ),
  );
});

it("prefills the current mappings and asks for both approvals again on resume", async () => {
  const onApproved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraBootstrapApproval
        projectId="resume-project"
        workspaceId="workspace"
        pairingId="pairing"
        resuming
        onApproved={onApproved}
      />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole<HTMLButtonElement>("button", {
    name: "settings:jira.bootstrap.resume",
  });
  expect(button.disabled).toBe(true);
  for (const name of ["statusMapping", "priorityMapping"]) {
    fireEvent.click(
      screen.getByRole("button", { name: `settings:jira.bootstrap.${name}` }),
    );
  }
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", {
      name: "In progress",
    }).value,
  ).toBe("working");
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", { name: "Critical" }).value,
  ).toBe("urgent");
  for (const name of [
    "settings:jira.bootstrap.kaneoAudience",
    "settings:jira.bootstrap.jiraAudience",
  ])
    fireEvent.click(screen.getByRole("checkbox", { name }));
  fireEvent.click(button);
  await waitFor(() => expect(onApproved).toHaveBeenCalledOnce());
  expect(approve).toHaveBeenCalledWith(
    "resume-project",
    "pairing",
    "preview-scope",
    { "301": "working" },
    { "41": "urgent" },
    {},
  );
});
