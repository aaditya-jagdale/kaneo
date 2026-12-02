import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SquareKanban } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard } from "@/components/settings/settings-card";
import { SettingsSection } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel } from "@/components/ui/collapsible";
import {
  disconnectJiraProjectPairing,
  getJiraProjectPairing,
  pauseJiraProjectPairing,
  repairJiraProjectPairing,
} from "@/fetchers/jira/project-pairing";
import { IntegrationRowSummary } from "../integration-row-summary";
import { IntegrationStatusBadge } from "../integration-status-badge";
import { getIntegrationStatus } from "../get-integration-status";
import { JiraPairingReviews } from "./jira-pairing-reviews";
import { JiraPairingHealth } from "./jira-pairing-health";
import { JiraBootstrapApproval } from "./jira-bootstrap-approval";
import { JiraProjectPairingForm } from "./jira-project-pairing-form";

export function JiraProjectPairingSection({
  hasActiveIssueProvider,
  projectId,
  workspaceId,
}: {
  hasActiveIssueProvider: boolean;
  projectId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<"unopened" | "open" | "closed">(
    "unopened",
  );
  const open = panel === "open";
  const queryClient = useQueryClient();
  const queryKey = ["jira-project-pairing", projectId];
  const pairing = useQuery({
    queryKey,
    queryFn: () => getJiraProjectPairing(projectId),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey });
  const disconnect = useMutation({
    mutationFn: (pairingId: string) =>
      disconnectJiraProjectPairing(projectId, pairingId),
    onSuccess: refresh,
  });
  const pause = useMutation({
    mutationFn: (pairingId: string) =>
      pauseJiraProjectPairing(projectId, pairingId),
    onSuccess: refresh,
  });
  const repair = useMutation({
    mutationFn: (pairingId: string) =>
      repairJiraProjectPairing(projectId, pairingId),
    onSuccess: refresh,
  });
  const repairRunning =
    pairing.data?.repairState === "pending" ||
    pairing.data?.repairState === "running";
  const { state } = getIntegrationStatus({
    queryStatus: pairing.status,
    hasData: Boolean(pairing.data) || pairing.isSuccess,
    configured: Boolean(pairing.data),
    isActive: pairing.data?.state === "active",
  });

  return (
    <SettingsSection>
      <SettingsCard>
        <Collapsible
          open={open}
          onOpenChange={(next) => setPanel(next ? "open" : "closed")}
        >
          <IntegrationRowSummary
            name={t("settings:jira.title")}
            icon={<SquareKanban className="text-blue-500" />}
            badge={
              pairing.data?.state === "bootstrapping" ? undefined : (
                <IntegrationStatusBadge state={state} />
              )
            }
            detail={
              pairing.data && pairing.data.state !== "bootstrapping"
                ? `${t("settings:jira.pairing.board")} ${pairing.data.jiraBoardId}`
                : undefined
            }
            description={
              pairing.data?.state === "bootstrapping"
                ? t("settings:jira.pairing.reserved")
                : undefined
            }
            state={state}
            open={open}
            onRetry={refresh}
          />
          <CollapsiblePanel keepMounted={panel !== "unopened"}>
            <div className="space-y-3 border-t border-border bg-muted/30 p-4">
              {pairing.isPending ? (
                <p role="status">{t("settings:jira.pairing.loadingChoices")}</p>
              ) : pairing.isError ? (
                <p role="alert">{t("settings:jira.pairing.failed")}</p>
              ) : pairing.data ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {pairing.data.state !== "paused" && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pause.isPending || disconnect.isPending}
                      onClick={() => pause.mutate(pairing.data!.id)}
                    >
                      {t("settings:jira.pairing.pause")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disconnect.isPending || pause.isPending}
                    onClick={() => disconnect.mutate(pairing.data!.id)}
                  >
                    {t("settings:jira.pairing.disconnect")}
                  </Button>
                </div>
              ) : hasActiveIssueProvider ? (
                <p role="status">
                  {t("settings:jira.pairing.providerConflict")}
                </p>
              ) : (
                <JiraProjectPairingForm
                  workspaceId={workspaceId}
                  projectId={projectId}
                  onPaired={refresh}
                />
              )}
              {pairing.data && (
                <JiraPairingHealth
                  pairing={pairing.data}
                  refreshing={pairing.isFetching}
                  onRefresh={() => {
                    refresh();
                    void queryClient.invalidateQueries({
                      queryKey: ["jira-pairing-reviews", projectId],
                    });
                  }}
                />
              )}
              {pairing.data?.state === "active" && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={repairRunning || repair.isPending}
                  onClick={() => repair.mutate(pairing.data!.id)}
                >
                  {t("settings:jira.pairing.repair")}
                </Button>
              )}
              {repairRunning && (
                <p role="status">{t("settings:jira.pairing.repairQueued")}</p>
              )}
              {(repair.isError ||
                pairing.data?.repairState === "failed" ||
                pairing.data?.repairState === "needs_review") && (
                <p role="status">
                  {t("settings:jira.pairing.repairIncomplete")}
                </p>
              )}
              {pairing.data &&
                ((pairing.data.state === "bootstrapping" &&
                  !pairing.data.bootstrapApproved) ||
                  (pairing.data.state === "paused" &&
                    !pairing.data.webhookCleanupPending)) && (
                  <JiraBootstrapApproval
                    key={pairing.data.id + ":" + pairing.data.state}
                    projectId={projectId}
                    workspaceId={workspaceId}
                    pairingId={pairing.data.id}
                    resuming={pairing.data.state === "paused"}
                    onApproved={refresh}
                  />
                )}
              {pairing.data && (
                <JiraPairingReviews
                  key={pairing.data.id}
                  projectId={projectId}
                  pairingId={pairing.data.id}
                  canVerify={
                    pairing.data.state === "active" ||
                    (pairing.data.state === "bootstrapping" &&
                      pairing.data.bootstrapApproved)
                  }
                />
              )}
              {pairing.data?.state === "paused" &&
                (pairing.data.webhookCleanupPending ||
                  pairing.data.webhookDegraded) && (
                  <div className="space-y-2">
                    <p role="status">
                      {t("settings:jira.pairing.pausedCleanupPending")}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pause.isPending}
                      onClick={() => pause.mutate(pairing.data!.id)}
                    >
                      {t("settings:jira.pairing.retryCleanup")}
                    </Button>
                  </div>
                )}
              {(disconnect.isError || pause.isError) && (
                <p role="alert">{t("settings:jira.pairing.failed")}</p>
              )}
              {!pairing.data &&
                disconnect.data?.webhookCleanupPending &&
                disconnect.variables && (
                  <div className="space-y-2">
                    <p role="status">
                      {t("settings:jira.pairing.cleanupPending")}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disconnect.isPending}
                      onClick={() => disconnect.mutate(disconnect.variables!)}
                    >
                      {t("settings:jira.pairing.retryCleanup")}
                    </Button>
                  </div>
                )}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </SettingsCard>
    </SettingsSection>
  );
}
