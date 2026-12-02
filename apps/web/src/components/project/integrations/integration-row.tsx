import { DisabledIntegrationDisconnect } from "./disabled-integration-disconnect";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { IntegrationStatus } from "@/components/project/integrations/get-integration-status";
import type { IntegrationDefinition } from "@/components/project/integrations/integration-definitions";
import { IntegrationStatusBadge } from "@/components/project/integrations/integration-status-badge";
import { Collapsible, CollapsiblePanel } from "@/components/ui/collapsible";
import { cn } from "@/lib/cn";
import { IntegrationRowSummary } from "./integration-row-summary";

type IntegrationRowProps = {
  disabled?: boolean;
  onRetry: () => void;
  integration: IntegrationDefinition;
  projectId: string;
  status: IntegrationStatus | undefined;
};

export function IntegrationRow({
  integration,
  onRetry,
  projectId,
  status,
  disabled = false,
}: IntegrationRowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const name =
    typeof integration.name === "string"
      ? integration.name
      : t(integration.name.key);
  const state = status?.state ?? "loading";
  const isSetUp = state === "connected" || state === "paused";

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <IntegrationRowSummary
        name={name}
        icon={
          <integration.icon
            aria-hidden="true"
            className={cn("size-4", integration.iconClassName)}
          />
        }
        badge={<IntegrationStatusBadge state={state} />}
        detail={!disabled && isSetUp ? status?.detail : undefined}
        description={
          disabled
            ? t("settings:projectIntegrations.turnedOffByAdmin")
            : t(integration.descriptionKey)
        }
        state={state}
        open={open}
        onRetry={onRetry}
        action={
          disabled ? (
            <DisabledIntegrationDisconnect
              integrationId={integration.id}
              projectId={projectId}
              name={name}
            />
          ) : undefined
        }
      />
      {!disabled ? (
        <CollapsiblePanel>
          <div className="border-t border-border bg-muted/30">
            <integration.Settings projectId={projectId} />
          </div>
        </CollapsiblePanel>
      ) : null}
    </Collapsible>
  );
}
