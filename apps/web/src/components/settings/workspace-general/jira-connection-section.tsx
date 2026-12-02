import { useMutation, useQuery } from "@tanstack/react-query";
import { SquareKanban } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getIntegrationStatus } from "@/components/project/integrations/get-integration-status";
import { IntegrationRowSummary } from "@/components/project/integrations/integration-row-summary";
import { IntegrationStatusBadge } from "@/components/project/integrations/integration-status-badge";
import { SettingsCard } from "@/components/settings/settings-card";
import { SettingsSection } from "@/components/settings/settings-section";
import { StatusBadge } from "@/components/settings/status-badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  completeWorkspaceJiraConnection,
  listWorkspaceJiraConnections,
  startWorkspaceJiraConnection,
} from "@/fetchers/jira/workspace-connection";
import {
  rememberJiraOAuthAttempt,
  takeJiraOAuthReturn,
} from "./jira-oauth-return";

export function JiraConnectionSection({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [siteUrl, setSiteUrl] = useState("");
  const [callbackStatus, setCallbackStatus] = useState<
    "idle" | "pending" | "success" | "error"
  >("idle");
  const {
    data: connections,
    isPending,
    isError,
    status: queryStatus,
    refetch,
  } = useQuery({
    queryKey: ["jira-workspace-connections", workspaceId],
    queryFn: () => listWorkspaceJiraConnections(workspaceId),
  });
  const start = useMutation({
    mutationFn: async () => {
      const site = siteUrl.trim();
      const { authorizationUrl } = await startWorkspaceJiraConnection(
        workspaceId,
        site,
      );
      rememberJiraOAuthAttempt(workspaceId, site);
      window.location.assign(authorizationUrl);
    },
  });
  const site =
    connections?.find((connection) => connection.state === "active") ??
    connections?.[0];
  const { state } = getIntegrationStatus({
    queryStatus,
    hasData: Boolean(site) || queryStatus === "success",
    configured: Boolean(site),
    isActive: site?.state === "active",
  });

  useEffect(() => {
    const returned = takeJiraOAuthReturn(workspaceId);
    if (returned === null) return;
    setOpen(true);
    if (!returned) {
      setCallbackStatus("error");
      return;
    }
    setCallbackStatus("pending");
    void completeWorkspaceJiraConnection(workspaceId, returned).then(
      () => {
        setCallbackStatus("success");
        setOpen(false);
        void refetch();
      },
      () => setCallbackStatus("error"),
    );
  }, [workspaceId, refetch]);

  return (
    <SettingsSection>
      <SettingsCard>
        <Collapsible open={open} onOpenChange={setOpen}>
          <IntegrationRowSummary
            name={t("settings:jira.title")}
            icon={<SquareKanban className="text-blue-500" />}
            badge={
              site?.state === "reauth_required" ? (
                <StatusBadge tone="warning">
                  {t("settings:jira.reauthorize")}
                </StatusBadge>
              ) : (
                <IntegrationStatusBadge state={state} />
              )
            }
            detail={site?.siteUrl}
            description={t("settings:jira.description")}
            state={state}
            open={open}
            onRetry={() => void refetch()}
          />
          <CollapsiblePanel>
            <div className="space-y-4 border-t border-border bg-muted/30 p-4">
              {isPending && <p role="status">{t("settings:jira.loading")}</p>}
              {isError && <p role="alert">{t("settings:jira.loadFailed")}</p>}
              {connections && connections.length > 0 && (
                <ul className="space-y-2">
                  {connections.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-sm"
                    >
                      <span className="break-all">{item.siteUrl}</span>
                      <span className="text-muted-foreground">
                        {item.state === "active"
                          ? t("settings:jira.connected")
                          : item.state === "paused"
                            ? t("settings:jira.paused")
                            : t("settings:jira.reauthorize")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  start.mutate();
                }}
              >
                <Field className="min-w-48 flex-1">
                  <FieldLabel>{t("settings:jira.siteLabel")}</FieldLabel>
                  <Input
                    type="url"
                    autoComplete="url"
                    placeholder="https://example.atlassian.net"
                    value={siteUrl}
                    onChange={(event) => setSiteUrl(event.target.value)}
                    required
                  />
                </Field>
                <Button
                  type="submit"
                  disabled={start.isPending || callbackStatus === "pending"}
                >
                  {t("settings:jira.connect")}
                </Button>
              </form>
              {callbackStatus === "pending" && (
                <p role="status">{t("settings:jira.completing")}</p>
              )}
              {(start.isError || callbackStatus === "error") && (
                <p role="alert">{t("settings:jira.connectFailed")}</p>
              )}
            </div>
          </CollapsiblePanel>
          {callbackStatus === "success" && (
            <p className="sr-only" role="status">
              {t("settings:jira.completed")}
            </p>
          )}
        </Collapsible>
      </SettingsCard>
    </SettingsSection>
  );
}
