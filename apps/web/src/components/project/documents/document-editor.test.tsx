import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { DocumentEditor } from "./document-editor";
import { saveDocument } from "@/fetchers/project/document-actions";
import { toast } from "@/lib/toast";

vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Markdown"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/fetchers/project/document-actions", () => ({
  saveDocument: vi.fn(),
  createDocument: vi.fn(),
  deleteDocument: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([true, false])(
  "saves editable text with the version loaded when editing began (markdown=%s)",
  async (markdown) => {
    vi.mocked(saveDocument).mockResolvedValue({ id: "d" });
    const onClose = vi.fn();
    const client = new QueryClient();
    const view = (initial: string, version: string) => (
      <QueryClientProvider client={client}>
        <DocumentEditor
          id="d"
          projectId="p"
          initial={initial}
          version={version}
          markdown={markdown}
          onClose={onClose}
        />
      </QueryClientProvider>
    );
    const { rerender } = render(view("Original", "v1"));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "My edits" },
    });
    rerender(view("Remote edits", "v2"));
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:documents.save" }),
    );
    await waitFor(() =>
      expect(saveDocument).toHaveBeenCalledWith("p", "d", "My edits", "v1"),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  },
);
it("preserves draft text when saving fails", async () => {
  vi.mocked(saveDocument).mockRejectedValue(new Error("Conflict"));
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DocumentEditor
        id="d"
        projectId="p"
        initial="Original"
        version="v1"
        markdown={false}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Keep this" },
  });
  fireEvent.click(screen.getByRole("button", { name: "tasks:documents.save" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(screen.getByRole("textbox")).toHaveValue("Keep this");
  expect(onClose).not.toHaveBeenCalled();
});
