import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { getColumnIcon } from "@/lib/column";
import { getStatusDisplayLabel } from "@/lib/i18n/domain";
import { getDocumentTasks } from "@/fetchers/project/document-actions";
import { Button } from "@/components/ui/button";
import { getTaskPath } from "@/lib/task-link";

export function LinkedDocumentTasks({
  projectId,
  id,
}: {
  projectId: string;
  id: string;
}) {
  const { t } = useTranslation();
  const { data: columns = [] } = useGetColumns(projectId);
  const {
    data,
    isPending,
    isError,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["project-documents", projectId, "tasks", id],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      getDocumentTasks(projectId, id, pageParam, signal),
    getNextPageParam: (last) => last.nextPage ?? undefined,
  });
  const tasks = data?.pages.flatMap((page) => page.tasks) ?? [];
  return (
    <section
      className="flex flex-col gap-3 border-t border-border pt-6"
      aria-label={t("tasks:documents.linkedTasks")}
    >
      <h2 className="text-sm font-semibold">
        {t("tasks:documents.linkedTasks")}
      </h2>
      {isPending ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t("tasks:documents.loading")}
        </p>
      ) : isError ? (
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t("tasks:documents.linkedTasksError")}
        </Button>
      ) : tasks.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {tasks.map((task) => {
            const column = columns.find(
              (column) => column.slug === task.status,
            );
            return (
              <a
                key={task.id}
                href={getTaskPath({
                  workspaceId: task.workspaceId,
                  projectId: task.projectId,
                  taskId: task.id,
                })}
                className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="mt-0.5 shrink-0">
                  {getColumnIcon(
                    task.status,
                    column?.isFinal,
                    column?.icon,
                    column?.color,
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {task.title}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {task.number ? `#${task.number} · ` : ""}
                    {getStatusDisplayLabel(task.status, column?.name)}
                  </span>
                </span>
              </a>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("tasks:documents.noLinkedTasks")}
        </p>
      )}
      {hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t("tasks:documents.loadMore")}
        </Button>
      )}
    </section>
  );
}
