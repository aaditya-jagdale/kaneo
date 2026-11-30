import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { errorMessage } from "@/components/project/error-message";
import { toast } from "@/lib/toast";
import { useDocumentMutations } from "./use-document-mutations";

export function NewDocument({
  projectId,
  onCreated,
}: {
  projectId: string;
  onCreated: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const { create } = useDocumentMutations(projectId);
  const submit = async () => {
    try {
      const document = await create.mutateAsync(name);
      setOpen(false);
      onCreated(document.id);
    } catch (error) {
      toast.error(errorMessage(error, t("tasks:documents.createError")));
    }
  };
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-5 rounded-lg p-0 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        aria-label={t("tasks:documents.new")}
        onClick={() => {
          setName(t("tasks:documents.untitled"));
          setOpen(true);
        }}
      >
        <Plus aria-hidden="true" />
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("tasks:documents.new")}
        confirmLabel={t("tasks:documents.create")}
        destructive={false}
        pending={create.isPending}
        confirmDisabled={!name.trim()}
        onConfirm={() => void submit()}
      >
        <Field>
          <FieldLabel htmlFor="document-name">
            {t("tasks:documents.name")}
          </FieldLabel>
          <Input
            id="document-name"
            autoFocus
            value={name}
            maxLength={240}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </ConfirmDialog>
    </>
  );
}
