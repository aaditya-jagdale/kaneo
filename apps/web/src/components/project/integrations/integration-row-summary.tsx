import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SettingsIconTile } from "@/components/settings/settings-icon-tile";
import { Button, buttonVariants } from "@/components/ui/button";
import { CollapsibleTrigger } from "@/components/ui/collapsible";
import type { IntegrationState } from "./get-integration-status";
import { integrationTriggerLabel } from "./integration-trigger-label";

export function IntegrationRowSummary({
  name,
  icon,
  badge,
  detail,
  description,
  action,
  state,
  open,
  onRetry,
}: {
  name: string;
  icon: ReactNode;
  badge?: ReactNode;
  detail?: string;
  description?: ReactNode;
  action?: ReactNode;
  state: IntegrationState;
  open: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3.5 px-4 py-3.5">
      <SettingsIconTile className="text-foreground">{icon}</SettingsIconTile>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <p className="truncate text-sm font-medium">{name}</p>
          {badge}
        </div>
        {detail ? (
          <p className="truncate font-mono text-xs text-muted-foreground">
            {detail}
          </p>
        ) : (
          description && (
            <p className="line-clamp-2 text-xs text-muted-foreground">
              {description}
            </p>
          )
        )}
      </div>
      {action ??
        (state === "unavailable" && !open ? (
          <Button
            className="w-24 shrink-0"
            onClick={onRetry}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("common:error.tryAgain")}
          </Button>
        ) : (
          <CollapsibleTrigger
            disabled={state === "loading" && !open}
            className={buttonVariants({
              variant: "outline",
              size: "sm",
              className: "w-24 shrink-0",
            })}
          >
            {t(integrationTriggerLabel(state, open))}
          </CollapsibleTrigger>
        ))}
    </div>
  );
}
