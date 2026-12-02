import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { JiraPairingReviews } from "./jira-pairing-reviews";

const actions = vi.hoisted(() => ({
  list: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("@/fetchers/jira/project-pairing", () => ({
  listJiraProjectReviews: actions.list,
  verifyJiraReviewCandidate: actions.verify,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

it("submits numeric Jira IDs and shows verification progress for the selected job", async () => {
  const job = {
    id: "create-job",
    type: "create_issue",
    reason: "create_issue_unconfirmed",
    taskId: "task",
    candidateKind: "issue",
    taskIds: [],
    canRetry: true,
  };
  actions.list
    .mockResolvedValueOnce({
      reviews: [{ ...job, verification: null }],
      next: null,
    })
    .mockResolvedValue({
      reviews: [{ ...job, verification: "pending" }],
      next: null,
    });
  actions.verify.mockResolvedValue({ queued: true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JiraPairingReviews projectId="project" pairingId="pairing" canVerify />
    </QueryClientProvider>,
  );
  const retry = await screen.findByRole<HTMLButtonElement>("button", {
    name: "settings:jira.review.retry",
  });
  expect(retry.disabled).toBe(true);
  const risk = screen.getByRole("checkbox", {
    name: "settings:jira.review.duplicateWarning",
  });
  fireEvent.click(risk);
  expect(retry.disabled).toBe(false);
  const input = await screen.findByRole("textbox", {
    name: "settings:jira.review.issueId",
  });
  const verify = screen.getByRole<HTMLButtonElement>("button", {
    name: "settings:jira.review.verify",
  });
  fireEvent.change(input, { target: { value: "SCRUM-1" } });
  expect(verify.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "123" } });
  fireEvent.click(verify);
  await waitFor(() =>
    expect(actions.verify).toHaveBeenCalledWith(
      "project",
      "pairing",
      "create-job",
      "123",
    ),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "settings:jira.review.verifying",
  );
  expect(verify.disabled).toBe(true);
});
