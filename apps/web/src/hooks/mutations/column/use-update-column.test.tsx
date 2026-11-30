import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import updateColumn from "@/fetchers/column/update-column";
import { useUpdateColumn } from "./use-update-column";

vi.mock("@/fetchers/column/update-column", () => ({ default: vi.fn() }));
afterEach(cleanup);

it.each(["red", null])(
  "refreshes every cached view after saving color %s",
  async (color) => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { queryFn: async () => ({ color }), retry: false },
      },
    });
    const keys = [
      ["columns", "p"],
      ["tasks", "p"],
      ["public-project", "p"],
      ["assigned-tasks", "w", { countOnly: false }],
    ];
    for (const key of keys) client.setQueryData(key, { color: "blue" });
    client.setQueryData(["tasks", "other"], { color: "green" });
    vi.mocked(updateColumn).mockResolvedValue({ color } as Awaited<
      ReturnType<typeof updateColumn>
    >);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUpdateColumn(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ id: "c", projectId: "p", data: { color } }),
    );
    expect(updateColumn).toHaveBeenLastCalledWith("c", { color });
    for (const key of keys.slice(0, 2))
      expect(client.getQueryData(key)).toEqual({ color });
    for (const key of keys.slice(2))
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(["tasks", "other"])?.isInvalidated).toBe(false);
    client.clear();
  },
);
