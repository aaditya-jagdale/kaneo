import { DocumentEditor } from "./document-editor";
import { LinkedDocumentTasks } from "./linked-document-tasks";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { useDocumentMutations } from "./use-document-mutations";
import { errorMessage } from "@/components/project/error-message";
import { MarkdownRenderer } from "@/components/public-project/markdown-renderer";
import { downloadDocument } from "./download-document";
import { useQuery } from "@tanstack/react-query";
import {
  Copy,
  Download,
  Ellipsis,
  FileText,
  Link2,
  Pencil,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";
import { copyDocumentImage } from "./copy-document-image";
import { documentPreviewKind, loadDocument } from "./document-content";
import type { ProjectDocument } from "./types";

type DocumentPreviewProps = {
  document: ProjectDocument;
  projectId: string;
  canManage?: boolean;
  startEditing?: boolean;
  onDeleted?: () => void;
};

export function DocumentPreview({
  document,
  projectId,
  canManage = false,
  startEditing = false,
  onDeleted,
}: DocumentPreviewProps) {
  const { t, i18n } = useTranslation();
  const kind = documentPreviewKind(document);
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["project-documents", projectId, "content", document.id],
    queryFn: ({ signal }) => loadDocument(document, signal, projectId),
    enabled: kind !== "unsupported",
    retry: false,
    gcTime: 0,
  });
  const [editing, setEditing] = useState(startEditing);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { remove } = useDocumentMutations(projectId);
  const deleteFile = async () => {
    try {
      await remove.mutateAsync(document.id);
      setConfirmDelete(false);
      onDeleted?.();
    } catch (error) {
      toast.error(errorMessage(error, t("tasks:documents.deleteError")));
    }
  };
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    try {
      await downloadDocument(document.id, document.filename);
    } catch {
      toast.error(t("tasks:documents.downloadError"));
    } finally {
      setDownloading(false);
    }
  };
  const [imageUrl, setImageUrl] = useState<string>();
  useEffect(() => {
    if (!data?.blob) return;
    const url = URL.createObjectURL(data.blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [data?.blob]);

  const notifyCopy = (ok: boolean) => {
    if (ok) toast.success(t("tasks:documents.copied"));
    else toast.error(t("tasks:documents.copyError"));
  };
  const copyLink = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("document", document.id);
    url.searchParams.set("filename", document.filename);
    notifyCopy(await copyToClipboard(url.href));
  };
  const copyContent = async () => {
    if (data?.text !== null && data?.text !== undefined)
      notifyCopy(await copyToClipboard(data.text));
    else if (data?.blob) notifyCopy(await copyDocumentImage(data.blob));
  };

  return (
    <article
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      aria-label={document.filename}
    >
      <header className="flex items-center justify-between gap-3 border-b border-border/80 px-5 py-3">
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <FileText className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {t("tasks:documents.title")} / {document.filename}
          </span>
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("tasks:documents.copyLink")}
            onClick={() => void copyLink()}
          >
            <Link2 aria-hidden="true" />
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0"
                  aria-label={t("tasks:bulk.moreActions")}
                />
              }
            >
              <Ellipsis aria-hidden="true" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuGroup>
                {canManage && (kind === "markdown" || kind === "text") && (
                  <MenuItem
                    disabled={!data?.version || isError || editing}
                    onClick={() => setEditing(true)}
                  >
                    <Pencil aria-hidden="true" />
                    {t("tasks:documents.edit")}
                  </MenuItem>
                )}
                {kind !== "unsupported" && (
                  <MenuItem
                    disabled={!data || isError}
                    onClick={() => void copyContent()}
                  >
                    <Copy aria-hidden="true" />
                    {t(
                      kind === "image"
                        ? "tasks:documents.copyImage"
                        : "tasks:documents.copyText",
                    )}
                  </MenuItem>
                )}
                <MenuItem
                  disabled={downloading}
                  onClick={() => void download()}
                >
                  <Download aria-hidden="true" />
                  {t("tasks:documents.download")}
                </MenuItem>
                {canManage && (
                  <MenuItem
                    variant="destructive"
                    disabled={editing || remove.isPending}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 aria-hidden="true" />
                    {t("tasks:documents.delete")}
                  </MenuItem>
                )}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        </div>
      </header>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("tasks:documents.deleteTitle", { name: document.filename })}
        description={t("tasks:documents.deleteDescription")}
        confirmLabel={t("tasks:documents.delete")}
        pending={remove.isPending}
        onConfirm={() => void deleteFile()}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-8 sm:px-10 sm:py-12">
          <div className="flex flex-col gap-3">
            <p className="text-xs font-medium text-muted-foreground">
              {t(
                editing
                  ? "tasks:documents.editing"
                  : "tasks:documents.readOnly",
              )}
            </p>
            <h1 className="break-words text-2xl font-semibold tracking-tight">
              {document.filename}
            </h1>
            <p className="text-xs text-muted-foreground">
              {new Intl.DateTimeFormat(i18n.language, {
                dateStyle: "medium",
              }).format(new Date(document.createdAt))}{" "}
              ·{" "}
              {new Intl.NumberFormat(i18n.language, {
                maximumFractionDigits: 1,
              }).format(document.size / 1024)}{" "}
              KB
            </p>
          </div>
          {kind === "unsupported" ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t("tasks:documents.noPreview")}</EmptyTitle>
                <EmptyDescription>
                  {t("tasks:documents.noPreviewDescription")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : isError && !data ? (
            <Empty role="alert">
              <EmptyHeader>
                <EmptyTitle>{t("tasks:documents.previewError")}</EmptyTitle>
                <EmptyDescription>
                  {t("tasks:documents.previewErrorDescription")}
                </EmptyDescription>
              </EmptyHeader>
              <Button variant="outline" onClick={() => void refetch()}>
                {t("tasks:documents.retry")}
              </Button>
            </Empty>
          ) : isPending ? (
            <div
              role="status"
              aria-label={t("tasks:documents.loading")}
              className="flex flex-col gap-3"
            >
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-2/3" />
            </div>
          ) : editing && canManage && data?.version ? (
            <DocumentEditor
              id={document.id}
              projectId={projectId}
              initial={data.text ?? ""}
              version={data.version}
              markdown={kind === "markdown"}
              onClose={() => setEditing(false)}
            />
          ) : kind === "markdown" ? (
            <MarkdownRenderer content={data?.text ?? ""} />
          ) : kind === "text" ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-7 text-foreground">
              {data?.text}
            </pre>
          ) : imageUrl ? (
            <img
              src={imageUrl}
              alt={document.filename}
              className="h-auto max-w-full self-start rounded-lg border border-border object-contain"
            />
          ) : null}
          <LinkedDocumentTasks projectId={projectId} id={document.id} />
        </div>
      </div>
    </article>
  );
}
