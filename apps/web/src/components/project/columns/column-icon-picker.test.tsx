import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ColumnIconPicker } from "./column-icon-picker";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
afterEach(cleanup);

it("selects and clears a color without changing the icon", async () => {
  const onChangeColor = vi.fn();
  const onSelect = vi.fn();
  render(
    <ColumnIconPicker
      selected="Circle"
      label="Edit icon"
      color="blue"
      onChangeColor={onChangeColor}
      onSelect={onSelect}
    >
      <span>Icon</span>
    </ColumnIconPicker>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit icon" }));
  fireEvent.click(await screen.findByRole("button", { name: "Crimson" }));
  expect(onChangeColor).toHaveBeenLastCalledWith("red");
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "settings:columnEditor.defaultColor" }),
  );
  expect(onChangeColor).toHaveBeenLastCalledWith(null);
});

it("disables editing for read-only users", () => {
  render(
    <ColumnIconPicker
      selected="Circle"
      label="Edit icon"
      disabled
      onChangeColor={vi.fn()}
      onSelect={vi.fn()}
    >
      <span>Icon</span>
    </ColumnIconPicker>,
  );
  expect(screen.getByRole("button", { name: "Edit icon" })).toBeDisabled();
});
