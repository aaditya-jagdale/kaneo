import { expect, it } from "vite-plus/test";
import { documentPreviewKind } from "./document-content";

it("previews text and safe raster images while keeping active formats and large files out", () => {
  expect(documentPreviewKind({ mimeType: "text/markdown", size: 20 })).toBe(
    "markdown",
  );
  expect(documentPreviewKind({ mimeType: "application/json", size: 20 })).toBe(
    "text",
  );
  expect(documentPreviewKind({ mimeType: "text/html", size: 20 })).toBe("text");
  expect(documentPreviewKind({ mimeType: "image/png", size: 20 })).toBe(
    "image",
  );
  expect(documentPreviewKind({ mimeType: "image/svg+xml", size: 20 })).toBe(
    "unsupported",
  );
  expect(documentPreviewKind({ mimeType: "application/pdf", size: 20 })).toBe(
    "unsupported",
  );
  expect(
    documentPreviewKind({ mimeType: "text/plain", size: 11 * 1024 * 1024 }),
  ).toBe("unsupported");
});

it.each(["README.md", "notes.MD"])(
  "recognizes %s regardless of its stored MIME type",
  (filename) => {
    for (const mimeType of [
      "application/octet-stream",
      "text/plain",
      "image/png",
    ]) {
      expect(documentPreviewKind({ filename, mimeType, size: 20 })).toBe(
        "markdown",
      );
    }
    expect(
      documentPreviewKind({
        filename,
        mimeType: "text/plain",
        size: 11 * 1024 * 1024,
      }),
    ).toBe("unsupported");
  },
);
