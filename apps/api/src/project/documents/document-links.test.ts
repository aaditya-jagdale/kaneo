import { expect, it, vi } from "vite-plus/test";
import { referencesDocument } from "./document-links";

it("recognizes exact document links in task descriptions", () => {
  vi.stubEnv("KANEO_CLIENT_URL", "http://localhost:5173");
  const url =
    "http://localhost:5173/dashboard/workspace/w/project/p/documents?document=abc&filename=Guide.md";
  expect(referencesDocument(`[Guide](${url})`, "p", "abc")).toBe(true);
  expect(
    referencesDocument(
      `<kaneo-attachment url="${url.replace("&", "&amp;")}" />`,
      "p",
      "abc",
    ),
  ).toBe(true);
  expect(
    referencesDocument(
      url.replace("document=abc", "document=abcdef"),
      "p",
      "abc",
    ),
  ).toBe(false);
  expect(
    referencesDocument(
      url.replace("localhost:5173", "evil.example"),
      "p",
      "abc",
    ),
  ).toBe(false);
  expect(referencesDocument(url, "other", "abc")).toBe(false);
  expect(referencesDocument("/api/asset/abc", "p", "abc")).toBe(true);
  vi.unstubAllEnvs();
});
