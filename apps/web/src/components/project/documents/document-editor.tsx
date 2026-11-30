import { useBlocker } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import CommentEditor from "@/components/activity/comment-editor";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/components/project/error-message";
import { toast } from "@/lib/toast";
import { useDocumentMutations } from "./use-document-mutations";

export function DocumentEditor({
  id,
  projectId,
  initial,
  version,
  markdown,
  onClose,
}: {
  id: string;
  projectId: string;
  initial: string;
  version: string;
  markdown: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [baseline] = useState({ content: initial, version });
  const [content, setContent] = useState(initial);
  const { save } = useDocumentMutations(projectId);
  const dirty = content !== baseline.content;
  useBlocker({
    shouldBlockFn: () => dirty && !window.confirm(t("tasks:documents.discard")),
    enableBeforeUnload: dirty,
  });
  const submit = async () => {
    try {
      await save.mutateAsync({ id, content, version: baseline.version });
      onClose();
      toast.success(t("tasks:documents.saved"));
    } catch (error) {
      toast.error(errorMessage(error, t("tasks:documents.saveError")));
    }
  };
  return (
    <section
      className="flex flex-col gap-4"
      aria-label={t("tasks:documents.edit")}
    >
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={save.isPending || !dirty}
          onClick={() => void submit()}
        >
          {t("tasks:documents.save")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={save.isPending}
          onClick={() => {
            if (!dirty || window.confirm(t("tasks:documents.discard")))
              onClose();
          }}
        >
          {t("common:actions.cancel")}
        </Button>
        {dirty && (
          <span className="text-xs text-muted-foreground">
            {t("tasks:documents.unsaved")}
          </span>
        )}
      </div>
      {markdown ? (
        <CommentEditor
          value={content}
          onChange={setContent}
          disabled={save.isPending}
          projectId={projectId}
          showQuickAttachButton={false}
          showBubbleMenu
        />
      ) : (
        <Textarea
          aria-label={t("tasks:documents.content")}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          disabled={save.isPending}
          className="min-h-96 font-mono"
        />
      )}
    </section>
  );
}
