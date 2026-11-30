import { deleteDocument } from "@/fetchers/project/document-actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { DocumentPreview } from "./document-preview";
import { loadDocument } from "./document-content";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { copyDocumentImage } from "./copy-document-image";
import { toast } from "@/lib/toast";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "en-US" } }) };
});
vi.mock("@/lib/copy-to-clipboard", () => ({
  copyToClipboard: vi.fn().mockResolvedValue(true),
}));
vi.mock("./copy-document-image", () => ({
  copyDocumentImage: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./document-content", async (original) => ({
  ...(await original<typeof import("./document-content")>()),
  loadDocument: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const document = {
  id: "file",
  filename: "Notes.txt",
  taskId: "task",
  taskTitle: "Design",
  createdAt: "2026-11-30T00:00:00Z",
  mimeType: "text/plain",
  size: 10,
};
function show(overrides = {}) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DocumentPreview projectId="p" document={{ ...document, ...overrides }} />
    </QueryClientProvider>,
  );
}
async function openActions() {
  fireEvent.click(
    screen.getByRole("button", { name: "tasks:bulk.moreActions" }),
  );
  return within(await screen.findByRole("menu"));
}

it("renders text safely, copies its content and copies a document-specific link", async () => {
  vi.mocked(loadDocument).mockResolvedValue({
    text: '<script>alert("unsafe")</script>',
    blob: null,
  });
  const { container } = show();
  expect(
    await screen.findByText('<script>alert("unsafe")</script>'),
  ).toBeInTheDocument();
  expect(container.querySelector("script")).toBeNull();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  const actions = await openActions();
  expect(
    actions.queryByRole("menuitem", { name: "tasks:documents.edit" }),
  ).toBeNull();
  expect(
    actions.queryByRole("menuitem", { name: "tasks:documents.delete" }),
  ).toBeNull();
  fireEvent.click(
    actions.getByRole("menuitem", { name: "tasks:documents.copyText" }),
  );
  await waitFor(() =>
    expect(copyToClipboard).toHaveBeenCalledWith(
      '<script>alert("unsafe")</script>',
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "tasks:documents.copyLink" }),
  );
  await waitFor(() =>
    expect(copyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("document=file"),
    ),
  );
});
it("previews an image, copies its bytes, and cleans up its object URL", async () => {
  const blob = new Blob(["image"], { type: "image/png" });
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:preview";
      static revokeObjectURL = revoke;
    },
  );
  vi.mocked(loadDocument).mockResolvedValue({ text: null, blob });
  const { unmount } = show({ mimeType: "image/png", filename: "Sketch.png" });
  expect(await screen.findByRole("img")).toHaveAttribute("src", "blob:preview");
  fireEvent.click(
    (await openActions()).getByRole("menuitem", {
      name: "tasks:documents.copyImage",
    }),
  );
  await waitFor(() => expect(copyDocumentImage).toHaveBeenCalledWith(blob));
  unmount();
  expect(revoke).toHaveBeenCalledWith("blob:preview");
});
it("reports file errors and keeps a download action for unsupported formats", async () => {
  vi.mocked(loadDocument).mockRejectedValue(new Error("Forbidden"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "tasks:documents.previewError",
  );
  cleanup();
  show({ mimeType: "application/pdf", filename: "Report.pdf" });
  expect(screen.getByText("tasks:documents.noPreview")).toBeInTheDocument();
  expect(
    (await openActions()).getByRole("menuitem", {
      name: "tasks:documents.download",
    }),
  ).toBeEnabled();
});
it("reports clipboard permission failures", async () => {
  vi.mocked(loadDocument).mockResolvedValue({ text: "Notes", blob: null });
  vi.mocked(copyToClipboard).mockResolvedValueOnce(false);
  show();
  await screen.findByText("Notes");
  fireEvent.click(
    (await openActions()).getByRole("menuitem", {
      name: "tasks:documents.copyText",
    }),
  );
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("tasks:documents.copyError"),
  );
});

vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({ useGetActiveWorkspaceUsers: () => ({ data: undefined }) }),
);
vi.mock("@/hooks/queries/workspace-users/use-get-project-members", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/components/editor/use-editor-highlighter", () => {
  const state = {
    highlighter: null,
    highlighterRef: { current: null },
    languages: new Set(["text"]),
  };
  return { useEditorHighlighter: () => state };
});

it("renders .md files with the read-only task description engine and copies the Markdown source", async () => {
  const markdown =
    "# Getting started\n\nA **bold** introduction.\n\n- First step\n- Second step";
  vi.mocked(loadDocument).mockResolvedValue({ text: markdown, blob: null });
  const { container } = show({
    filename: "README.md",
    mimeType: "application/octet-stream",
  });
  expect(
    await screen.findByRole("heading", { name: "Getting started" }),
  ).toBeInTheDocument();
  expect(container.querySelector("strong")).toHaveTextContent("bold");
  expect(container.querySelectorAll("li")).toHaveLength(2);
  expect(container.querySelector(".ProseMirror")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  fireEvent.click(
    (await openActions()).getByRole("menuitem", {
      name: "tasks:documents.copyText",
    }),
  );
  await waitFor(() => expect(copyToClipboard).toHaveBeenCalledWith(markdown));
});

vi.mock("@/lib/i18n", () => ({ i18n: { t: (key: string) => key } }));

vi.mock("./linked-document-tasks", () => ({ LinkedDocumentTasks: () => null }));

vi.mock("@/fetchers/project/document-actions", async (original) => ({
  ...(await original<typeof import("@/fetchers/project/document-actions")>()),
  deleteDocument: vi.fn().mockResolvedValue(undefined),
}));
it("confirms shared-file deletion before removing the document", async () => {
  vi.mocked(loadDocument).mockResolvedValue({
    text: "Content",
    blob: null,
    version: "v1",
  });
  const onDeleted = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DocumentPreview
        projectId="p"
        document={document}
        canManage
        onDeleted={onDeleted}
      />
    </QueryClientProvider>,
  );
  const actions = await openActions();
  expect(actions.getAllByRole("menuitem")).toHaveLength(4);
  for (const item of actions.getAllByRole("menuitem")) {
    expect(item.firstElementChild?.tagName).toBe("svg");
  }
  fireEvent.click(
    actions.getByRole("menuitem", { name: "tasks:documents.delete" }),
  );
  const dialog = await screen.findByRole("alertdialog");
  expect(deleteDocument).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "tasks:documents.delete" }),
  );
  await waitFor(() => expect(deleteDocument).toHaveBeenCalledWith("p", "file"));
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
});
