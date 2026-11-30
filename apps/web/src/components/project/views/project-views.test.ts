import { expect, it } from "vite-plus/test";
import {
  TASK_LAYOUTS,
  resolveProjectView,
  routeForView,
  tasksViewFor,
} from "./project-views";

it("serves board and list from the board route", () => {
  expect(routeForView("list")).toBe("board");
  expect(routeForView("gantt")).toBe("gantt");
  expect(resolveProjectView("board", "list")).toBe("list");
  expect(resolveProjectView("calendar", "list")).toBe("calendar");
});

it("returns to the last task layout, falling back to board or list", () => {
  expect(tasksViewFor("calendar", "list")).toBe("calendar");
  expect(tasksViewFor("gantt", "board")).toBe("gantt");
  expect(tasksViewFor("board", "list")).toBe("list");
});

it("keeps Documents separate from task layouts", () => {
  expect(routeForView("documents")).toBe("documents");
  expect(resolveProjectView("documents", "list")).toBe("documents");
  expect(TASK_LAYOUTS.map((layout) => layout.id)).not.toContain("documents");
});
