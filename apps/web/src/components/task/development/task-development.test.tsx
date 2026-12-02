import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { TaskDevelopment } from "./task-development";

const { copyBranch, getLinks } = vi.hoisted(() => ({
  copyBranch: vi.fn(),
  getLinks: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/queries/external-link/use-external-links", () => ({
  default: () => ({ data: getLinks() }),
}));
vi.mock("../header/use-task-copy-actions", () => ({
  useTaskCopyActions: () => ({ branchName: "kan-42-fix-sidebar", copyBranch }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("shows the pull request status on the branch row and omits the commit", async () => {
  getLinks.mockReturnValue([
    {
      id: "branch",
      integrationId: "github-1",
      resourceType: "branch",
      externalId: "kan-42-fix-sidebar",
      url: "https://github.com/example/kaneo/tree/kan-42-fix-sidebar",
      metadata: {
        lastCommit: {
          sha: "abcdef0123456789",
          message: "Fix sidebar\n\nUpdate task details",
          author: "Taylor",
          timestamp: "2026-11-30T00:00:00Z",
        },
      },
    },
    {
      id: "other-branch",
      integrationId: "github-2",
      resourceType: "branch",
      externalId: "kan-42-fix-sidebar",
      title: "Same branch in another integration",
      url: "https://github.com/example/other/tree/kan-42-fix-sidebar",
    },
    {
      id: "pr",
      integrationId: "github-1",
      resourceType: "pull_request",
      externalId: "42",
      url: "https://github.com/example/kaneo/pull/42",
      title: "Show branch activity",
      metadata: { merged: true, state: "closed", branch: "kan-42-fix-sidebar" },
    },
  ]);
  render(
    <TaskDevelopment
      taskId="task"
      projectId="project"
      workspaceId="workspace"
    />,
  );

  const status = await screen.findByRole("link", {
    name: /#42.*tasks:pr\.merged/,
  });
  expect(status).toHaveAttribute(
    "href",
    "https://github.com/example/kaneo/pull/42",
  );
  const branch = screen.getByRole("link", { name: "kan-42-fix-sidebar" });
  expect(branch).toHaveAttribute(
    "href",
    "https://github.com/example/kaneo/tree/kan-42-fix-sidebar",
  );
  expect(branch.closest("li")).toBe(status.closest("li"));
  expect(
    screen
      .getByRole("link", { name: "Same branch in another integration" })
      .closest("li"),
  ).toHaveTextContent("tasks:development.noPullRequest");
  expect(screen.queryByText("Fix sidebar")).toBeNull();
  expect(screen.queryByText("abcdef0")).toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: "tasks:properties.copyTaskBranch" }),
  );
  expect(copyBranch).toHaveBeenCalledOnce();
});

it("shows the generated branch as unlinked before development links exist", async () => {
  getLinks.mockReturnValue([]);
  render(
    <TaskDevelopment
      taskId="task"
      projectId="project"
      workspaceId="workspace"
    />,
  );

  expect(await screen.findByText("kan-42-fix-sidebar")).toBeInTheDocument();
  expect(screen.getByText("tasks:development.notLinked")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});
