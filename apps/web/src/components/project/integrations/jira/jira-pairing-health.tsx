import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { getJiraProjectPairing } from "@/fetchers/jira/project-pairing";

type Pairing = NonNullable<Awaited<ReturnType<typeof getJiraProjectPairing>>>;

export function JiraPairingHealth({
  pairing,
  refreshing,
  onRefresh,
}: {
  pairing: Pairing;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { t, i18n } = useTranslation();
  const dateFormat = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const formatDate = (value: string) => dateFormat.format(new Date(value));

  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      {pairing.bootstrapPhase === "registering" && (
        <p>{t("settings:jira.bootstrap.queued")}</p>
      )}
      {pairing.bootstrapPhase === "waiting_for_delivery" && (
        <p>{t("settings:jira.bootstrap.waitingForWebhook")}</p>
      )}
      {pairing.bootstrapPhase === "importing" && (
        <p>{t("settings:jira.health.importing")}</p>
      )}
      {pairing.bootstrapPhase === "exporting" && (
        <p>{t("settings:jira.health.exporting")}</p>
      )}
      {pairing.bootstrapPhase === "finishing" && (
        <p>{t("settings:jira.health.finishing")}</p>
      )}
      {pairing.webhookDegraded && (
        <p role="status" className="text-foreground">
          {t("settings:jira.pairing.webhookDegraded")}
        </p>
      )}
      {pairing.webhookExpiresAt && (
        <p>
          {t("settings:jira.pairing.webhookExpiry", {
            date: formatDate(pairing.webhookExpiresAt),
          })}
        </p>
      )}
      {pairing.lastWebhookAt && (
        <p>
          {t("settings:jira.pairing.lastWebhook", {
            date: formatDate(pairing.lastWebhookAt),
          })}
        </p>
      )}
      {pairing.lastRepairAt && (
        <p>
          {t("settings:jira.pairing.lastRepair", {
            date: formatDate(pairing.lastRepairAt),
          })}
        </p>
      )}
      <p>
        {t("settings:jira.health.queue", {
          jobs: pairing.queuedJobs,
          issues: pairing.linkedIssues,
        })}
      </p>
      {pairing.oldestPendingAt && (
        <p>
          {t("settings:jira.health.oldestPending", {
            date: formatDate(pairing.oldestPendingAt),
          })}
        </p>
      )}
      {(pairing.expiredIssues > 0 || pairing.expiredComments > 0) && (
        <p role="status" className="text-foreground">
          {t("settings:jira.health.expired", {
            issues: pairing.expiredIssues,
            comments: pairing.expiredComments,
          })}
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        className="text-muted-foreground hover:text-foreground"
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCw aria-hidden="true" />
        {t("settings:jira.health.refresh")}
      </Button>
    </div>
  );
}
