import { expect, it } from "vite-plus/test";
import { projectDocumentLink } from "./project-document-link";

it("recognizes local project document links and rejects lookalikes", () => {
  const url =
    "http://localhost:5173/dashboard/workspace/w/project/p/documents?document=abc&filename=Guide.md";
  expect(projectDocumentLink(url, "http://localhost:5173", "p")?.filename).toBe(
    "Guide.md",
  );
  expect(
    projectDocumentLink(
      url.replace("localhost:5173", "evil.example"),
      "http://localhost:5173",
      "p",
    ),
  ).toBeNull();
  expect(projectDocumentLink(url, "http://localhost:5173", "other")).toBeNull();
  expect(
    projectDocumentLink(
      url.replace("document=abc", "document=bad%2Fid"),
      "http://localhost:5173",
      "p",
    ),
  ).toBeNull();
});
