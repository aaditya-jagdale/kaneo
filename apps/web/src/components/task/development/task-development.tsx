import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import useExternalLinks from "@/hooks/queries/external-link/use-external-links";
import { cn } from "@/lib/cn";
import { getExternalWebUrl } from "@/lib/external-url";
import { getPullRequests } from "@/lib/pull-request";
import type { ExternalLink } from "@/types/external-link";
import { HeaderIconButton } from "../header/header-icon-button";
import { useTaskCopyActions } from "../header/use-task-copy-actions";
import { SectionHeader } from "../sections/section-header";
import { DevelopmentRow } from "./development-row";

type TaskDevelopmentProps = {
  taskId: string;
  projectId: string;
  workspaceId: string;
  className?: string;
};

export function TaskDevelopment({
  taskId,
  projectId,
  workspaceId,
  className,
}: TaskDevelopmentProps) {
  const { t } = useTranslation();
  const { data, isPending, isError } = useExternalLinks(taskId);
  const links = data as ExternalLink[] | undefined;
  const { branchName, copyBranch } = useTaskCopyActions({
    taskId,
    projectId,
    workspaceId,
  });
  const branches =
    links?.filter((link) => link.resourceType === "branch") ?? [];
  const pullRequests = getPullRequests(links);
  const branchIdsWithPullRequests = new Set<string>();
  const pullRequestRows = pullRequests.map((pullRequest) => {
    const sourceBranch = pullRequest.metadata?.branch;
    const branch = branches.find(
      (entry) =>
        entry.externalId === sourceBranch &&
        entry.integrationId === pullRequest.integrationId,
    );
    if (branch) branchIdsWithPullRequests.add(branch.id);
    return { pullRequest, branch, sourceBranch };
  });
  const hasLinks = branches.length > 0 || pullRequests.length > 0;
  const showSuggestion = !hasLinks && !isPending && !isError && branchName;

  const copyButton = branchName && (
    <HeaderIconButton
      label={t("tasks:properties.copyTaskBranch")}
      shortcutId="copyBranchName"
      onClick={copyBranch}
      className="size-6.5"
    >
      <Copy />
    </HeaderIconButton>
  );

  return (
    <section
      aria-label={t("tasks:development.title")}
      className={cn("flex min-w-0 flex-col", className)}
    >
      <SectionHeader title={t("tasks:development.title")} action={copyButton} />

      {(hasLinks || showSuggestion) && (
        <ul>
          {pullRequestRows.map(({ pullRequest, branch, sourceBranch }) => (
            <DevelopmentRow
              key={pullRequest.id}
              name={
                branch?.title ||
                sourceBranch ||
                pullRequest.title ||
                `#${pullRequest.externalId}`
              }
              branchUrl={branch && getExternalWebUrl(branch.url)}
              pullRequest={pullRequest}
              pullRequestOnly={!sourceBranch}
            />
          ))}
          {branches
            .filter((branch) => !branchIdsWithPullRequests.has(branch.id))
            .map((branch) => (
              <DevelopmentRow
                key={branch.id}
                name={branch.title || branch.externalId}
                branchUrl={getExternalWebUrl(branch.url)}
              />
            ))}
          {showSuggestion && <DevelopmentRow name={branchName} unlinked />}
        </ul>
      )}

      {isPending ? (
        <Skeleton aria-label={t("common:empty.loading")} className="mx-2 h-8" />
      ) : isError && !links ? (
        <p className="px-2 py-1 text-muted-foreground text-xs">
          {t("tasks:development.loadError")}
        </p>
      ) : !hasLinks && !showSuggestion ? (
        <p className="px-2 py-1 text-muted-foreground text-xs">
          {t("tasks:development.empty")}
        </p>
      ) : null}
    </section>
  );
}
