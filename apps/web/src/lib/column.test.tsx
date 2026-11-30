import { CheckCircle2, Circle, CircleDot } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { getColumnIcon } from "./column";

describe("stored column icons", () => {
  it.each([
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "unknown-icon",
  ])("uses safe fallbacks for %s", (name) => {
    expect(getColumnIcon("to-do", false, name).type).toBe(Circle);
    expect(getColumnIcon("done", true, name).type).toBe(CheckCircle2);
    expect(getColumnIcon(name, false).type).toBe(Circle);
    expect(() =>
      renderToStaticMarkup(getColumnIcon("to-do", false, name)),
    ).not.toThrow();
  });
  it("applies saved colors to selected and fallback icons and resets to the theme", () => {
    for (const icon of ["CircleDot", "unknown-icon", null]) {
      expect(getColumnIcon("to-do", false, icon, "red").props.style).toEqual({
        color: "var(--color-red-600)",
      });
      expect(getColumnIcon("done", true, icon, "#123456").props.style).toEqual({
        color: "#123456",
      });
      expect(
        getColumnIcon("to-do", false, icon, null).props.style,
      ).toBeUndefined();
    }
  });
  it("keeps selected and default icons", () => {
    expect(getColumnIcon("to-do", false, "CircleDot").type).toBe(CircleDot);
    expect(getColumnIcon("in-progress").type).toBe(CircleDot);
    expect(getColumnIcon("done").type).toBe(CheckCircle2);
  });
});
