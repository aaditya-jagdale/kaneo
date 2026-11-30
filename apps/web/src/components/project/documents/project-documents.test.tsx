import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ProjectDocuments } from "./project-documents";
import { getProjectDocuments } from "@/fetchers/project/get-project-documents";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/fetchers/project/get-project-documents", () => ({
  getProjectDocuments: vi.fn(),
}));
vi.mock("./document-preview", () => ({
  DocumentPreview: ({ document }: { document: { filename: string } }) => (
    <article>{document.filename}</article>
  ),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const file = (id: string, filename: string) => ({
  id,
  filename,
  mimeType: "text/plain",
  size: 10,
  taskTitle: "Design",
  taskId: "task",
  createdAt: "2026-11-30T00:00:00Z",
});
function show(selectedId?: string) {
  const onSelect = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ProjectDocuments
        projectId="p"
        selectedId={selectedId}
        onSelect={onSelect}
      />
    </QueryClientProvider>,
  );
  return onSelect;
}
it("lists, searches and selects existing project attachments", async () => {
  vi.mocked(getProjectDocuments).mockResolvedValue({
    documents: [file("one", "Notes.txt"), file("two", "Sketch.png")],
    nextPage: null,
  });
  const select = show();
  fireEvent.click(await screen.findByRole("button", { name: /Sketch.png/ }));
  expect(select).toHaveBeenCalledWith("two");
  expect(screen.queryByText("Design")).toBeNull();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Notes" } });
  expect(screen.queryByRole("button", { name: /Sketch.png/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Notes.txt/ })).toBeInTheDocument();
});
it("resolves copied links to a document on a later page", async () => {
  vi.mocked(getProjectDocuments).mockImplementation(async (_id, page) => ({
    documents:
      page === 1 ? [file("one", "Notes.txt")] : [file("two", "Sketch.png")],
    nextPage: page === 1 ? 2 : null,
  }));
  show("two");
  expect(await screen.findByRole("article")).toHaveTextContent("Sketch.png");
});
it("shows a useful empty state and request errors", async () => {
  vi.mocked(getProjectDocuments).mockResolvedValue({
    documents: [],
    nextPage: null,
  });
  show();
  expect(await screen.findByText("tasks:documents.empty")).toBeInTheDocument();
  cleanup();
  vi.mocked(getProjectDocuments).mockRejectedValue(new Error("Unavailable"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "tasks:documents.loadError",
  );
});

vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateProjects: () => false,
    canUpdateTasks: () => false,
  }),
}));
