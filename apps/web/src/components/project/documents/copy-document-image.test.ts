import { afterEach, expect, it, vi } from "vite-plus/test";
import { copyDocumentImage } from "./copy-document-image";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("writes PNG bytes to the clipboard and reports rejected permissions", async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { write },
  });
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(public data: Record<string, unknown>) {}
    },
  );
  const png = new Blob(["png"], { type: "image/png" });
  expect(await copyDocumentImage(png)).toBe(true);
  expect(await write.mock.calls[0][0][0].data["image/png"]).toBe(png);
  write.mockRejectedValueOnce(new Error("Permission denied"));
  expect(await copyDocumentImage(png)).toBe(false);
});
