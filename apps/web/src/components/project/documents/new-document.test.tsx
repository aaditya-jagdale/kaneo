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
import { NewDocument } from "./new-document";
import { createDocument } from "@/fetchers/project/document-actions";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key === "tasks:documents.untitled" ? "Untitled.md" : key,
  }),
}));
vi.mock("@/fetchers/project/document-actions", () => ({
  createDocument: vi.fn(),
  saveDocument: vi.fn(),
  deleteDocument: vi.fn(),
}));
afterEach(cleanup);
it("creates a named document from the Markdown default and opens it", async () => {
  vi.mocked(createDocument).mockResolvedValue({ id: "new" });
  const onCreated = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewDocument projectId="p" onCreated={onCreated} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "tasks:documents.new" }));
  const dialog = await screen.findByRole("alertdialog");
  const name = within(dialog).getByRole("textbox", {
    name: "tasks:documents.name",
  });
  expect(name).toHaveValue("Untitled.md");
  fireEvent.change(name, { target: { value: "Guide.md" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "tasks:documents.create" }),
  );
  await waitFor(() =>
    expect(createDocument).toHaveBeenCalledWith("p", "Guide.md"),
  );
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith("new"));
});
