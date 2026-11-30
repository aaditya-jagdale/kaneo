import { NewDocument } from "./new-document";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useInfiniteQuery } from "@tanstack/react-query";
import { File, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getProjectDocuments } from "@/fetchers/project/get-project-documents";
import { cn } from "@/lib/cn";
import { DocumentPreview } from "./document-preview";

type ProjectDocumentsProps = {
  projectId: string;
  selectedId?: string;
  onSelect: (id?: string) => void;
};

export function ProjectDocuments({
  projectId,
  selectedId,
  onSelect,
}: ProjectDocumentsProps) {
  const { t } = useTranslation();
  const { canUpdateProjects, canUpdateTasks } = useWorkspacePermission();
  const canManage = canUpdateProjects() && canUpdateTasks();
  const [createdId, setCreatedId] = useState<string>();
  const [search, setSearch] = useState("");
  const {
    data,
    isPending,
    isError,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["project-documents", projectId],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      getProjectDocuments(projectId, pageParam, signal),
    getNextPageParam: (last) => last.nextPage ?? undefined,
  });
  const documents = [
    ...new Map(
      data?.pages
        .flatMap((page) => page.documents)
        .map((document) => [document.id, document]) ?? [],
    ).values(),
  ];
  const selected = selectedId
    ? documents.find((document) => document.id === selectedId)
    : documents[0];
  const query = search.trim().toLowerCase();
  const filtered = documents.filter((document) =>
    document.filename.toLowerCase().includes(query),
  );
  useEffect(() => {
    if (
      hasNextPage &&
      !isFetchingNextPage &&
      !isError &&
      (query || (selectedId && !selected))
    )
      void fetchNextPage();
  }, [
    hasNextPage,
    isFetchingNextPage,
    isError,
    query,
    selectedId,
    selected,
    fetchNextPage,
  ]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden md:flex-row">
      <aside
        className="flex max-h-64 shrink-0 flex-col border-b border-border/80 bg-muted/20 md:max-h-none md:w-72 md:border-r md:border-b-0"
        aria-label={t("tasks:documents.title")}
      >
        <div className="flex flex-col gap-3 border-b border-border/80 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              {t("tasks:documents.title")}
            </h2>
            <div className="flex items-center gap-2">
              {canManage && (
                <NewDocument
                  projectId={projectId}
                  onCreated={(id) => {
                    setCreatedId(id);
                    setSearch("");
                    onSelect(id);
                  }}
                />
              )}
            </div>
          </div>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              className="pl-9"
              size="sm"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label={t("tasks:documents.search")}
              placeholder={t("tasks:documents.search")}
            />
          </div>
        </div>
        <nav
          className="min-h-0 flex-1 overflow-y-auto p-2"
          aria-label={t("tasks:documents.files")}
        >
          {isPending ? (
            <div
              role="status"
              aria-label={t("tasks:documents.loading")}
              className="flex flex-col gap-2 p-2"
            >
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            filtered.map((document) => {
              return (
                <button
                  type="button"
                  key={document.id}
                  onClick={() => onSelect(document.id)}
                  aria-current={
                    selected?.id === document.id ? "page" : undefined
                  }
                  className={cn(
                    "flex w-full items-start gap-2.5 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                    selected?.id === document.id &&
                      "bg-accent text-accent-foreground",
                  )}
                >
                  <File
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {document.filename}
                    </span>
                  </span>
                </button>
              );
            })
          )}
          {!isPending && !isError && !filtered.length && (
            <p className="px-3 py-5 text-xs text-muted-foreground">
              {t(
                query
                  ? "tasks:documents.noMatches"
                  : "tasks:documents.emptyDescription",
              )}
            </p>
          )}
          {isError && (
            <div role="alert" className="flex flex-col gap-2 p-3 text-sm">
              <p>{t("tasks:documents.loadError")}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
              >
                {t("tasks:documents.retry")}
              </Button>
            </div>
          )}
          {hasNextPage && (
            <Button
              variant="ghost"
              className="mt-2 w-full"
              size="sm"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {t(
                isFetchingNextPage
                  ? "tasks:documents.loading"
                  : "tasks:documents.loadMore",
              )}
            </Button>
          )}
        </nav>
      </aside>
      {selected ? (
        <DocumentPreview
          key={selected.id}
          document={selected}
          projectId={projectId}
          canManage={canManage}
          startEditing={createdId === selected.id}
          onDeleted={() => onSelect(undefined)}
        />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {t(
                isPending || isFetchingNextPage
                  ? "tasks:documents.loading"
                  : selectedId
                    ? "tasks:documents.notFound"
                    : "tasks:documents.empty",
              )}
            </EmptyTitle>
            <EmptyDescription>
              {t(
                selectedId
                  ? "tasks:documents.notFoundDescription"
                  : "tasks:documents.emptyDescription",
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}
