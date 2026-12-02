import { GitBranch, GitPullRequest } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { getPullRequestStatus, type PullRequest } from "@/lib/pull-request";
import { sectionRowClass } from "../sections/section-row-class";
import { PullRequestStatusIcon } from "../task-pull-requests/pull-request-status-icon";

type DevelopmentRowProps = {
  name: string;
  branchUrl?: string | null;
  pullRequest?: PullRequest;
  pullRequestOnly?: boolean;
  unlinked?: boolean;
};

export function DevelopmentRow({
  name,
  branchUrl,
  pullRequest,
  pullRequestOnly,
  unlinked,
}: DevelopmentRowProps) {
  const { t } = useTranslation();
  const status = pullRequest && getPullRequestStatus(pullRequest);
  const label = status
    ? t(`tasks:pr.${status}`)
    : unlinked
      ? t("tasks:development.notLinked")
      : t("tasks:development.noPullRequest");
  const nameClass = "min-w-0 flex-1 truncate text-[13px] text-foreground/85";
  const Icon = pullRequestOnly ? GitPullRequest : GitBranch;

  return (
    <li
      className={cn(
        sectionRowClass,
        !branchUrl && !pullRequest && "hover:bg-transparent",
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {branchUrl ? (
        <a
          href={branchUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={name}
          className={cn(
            nameClass,
            "rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          {name}
        </a>
      ) : (
        <span className={nameClass} title={name}>
          {name}
        </span>
      )}
      {pullRequest && status ? (
        <a
          href={pullRequest.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t("tasks:pr.label")} #${pullRequest.externalId} · ${label}`}
          title={pullRequest.title || `#${pullRequest.externalId}`}
          className="flex min-w-0 max-w-[45%] items-center gap-1.5 rounded-sm text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PullRequestStatusIcon status={status} />
          <span className="truncate">{label}</span>
        </a>
      ) : (
        <span
          className="max-w-[45%] truncate text-muted-foreground text-xs"
          title={label}
        >
          {label}
        </span>
      )}
    </li>
  );
}
