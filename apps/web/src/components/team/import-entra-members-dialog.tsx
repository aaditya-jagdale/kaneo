import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useImportEntraMembers } from "@/hooks/mutations/workspace-user/use-import-entra-members";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useGetMyProjectAccess from "@/hooks/queries/workspace-users/use-get-my-project-access";
import { toast } from "@/lib/toast";
import { isProjectAccessComplete } from "./project-access/is-project-access-complete";
import {
  ALL_PROJECTS_ACCESS,
  type ProjectAccessValue,
  SELECTED_PROJECTS_ACCESS,
} from "./project-access/project-access-value";
import { toProjectAccessRequest } from "./project-access/to-project-access-request";
import ProjectAccessFields from "./project-access-fields";

export default function ImportEntraMembersDialog({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [chosenAccess, setChosenAccess] = useState<ProjectAccessValue | null>(
    null,
  );
  const { mutateAsync, isPending } = useImportEntraMembers();
  const myAccess = useGetMyProjectAccess(workspaceId, open);
  const allowAll = myAccess.data?.projectAccess === "all" && !myAccess.isError;
  const { data: projects, isLoading: isLoadingProjects } = useGetProjects({
    workspaceId,
    includeArchived: true,
    enabled: open,
  });
  const value =
    chosenAccess ?? (allowAll ? ALL_PROJECTS_ACCESS : SELECTED_PROJECTS_ACCESS);
  const access = toProjectAccessRequest(
    value,
    (projects ?? []).map(({ id }) => id),
  );
  const canImport =
    !isPending &&
    !myAccess.isPending &&
    (access.projectAccess !== "all" || allowAll) &&
    isProjectAccessComplete(access);

  const handleImport = async () => {
    if (!canImport) return;
    try {
      const result = await mutateAsync({
        param: { workspaceId },
        json:
          access.projectAccess === "all"
            ? { projectAccess: "all" }
            : { projectAccess: "selected", projectIds: access.projectIds },
      });
      toast.success(t("team:importMembers.success", { count: result.added }), {
        icon: DownloadIcon,
        description:
          result.skipped > 0
            ? t("team:importMembers.skipped", { count: result.skipped })
            : undefined,
      });
      setOpen(false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("team:importMembers.error"),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isPending) return;
        if (nextOpen) setChosenAccess(null);
        setOpen(nextOpen);
      }}
    >
      <DialogTrigger render={<Button size="xs" />}>
        <DownloadIcon data-icon="inline-start" />
        {t("team:importMembers.title")}
      </DialogTrigger>
      <DialogPopup className="w-full max-w-md" showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>{t("team:importMembers.title")}</DialogTitle>
          <DialogDescription>
            {t("team:importMembers.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ProjectAccessFields
            value={value}
            onChange={setChosenAccess}
            projects={projects}
            isLoadingProjects={isLoadingProjects}
            allowAll={allowAll}
            disabled={isPending || myAccess.isPending}
          />
        </DialogPanel>
        <DialogFooter>
          <DialogClose
            render={<Button size="sm" variant="outline" disabled={isPending} />}
          >
            {t("common:actions.cancel")}
          </DialogClose>
          <Button size="sm" disabled={!canImport} onClick={handleImport}>
            {t(
              isPending
                ? "team:importMembers.importing"
                : "team:importMembers.title",
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
