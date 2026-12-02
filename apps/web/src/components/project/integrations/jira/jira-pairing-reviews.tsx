import { RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard } from "@/components/settings/settings-card";
import { Button } from "@/components/ui/button";
import { listJiraProjectReviews } from "@/fetchers/jira/project-pairing";
import { JiraReviewDecision } from "./jira-review-decision";
import { JiraReviewCandidate } from "./jira-review-candidate";

export function JiraPairingReviews({
  projectId,
  pairingId,
  canVerify,
}: {
  projectId: string;
  pairingId: string;
  canVerify: boolean;
}) {
  const { t } = useTranslation();
  const [after, setAfter] = useState<string>();
  const query = useQuery({
    queryKey: ["jira-pairing-reviews", projectId, pairingId, after],
    queryFn: () => listJiraProjectReviews(projectId, pairingId, after),
  });
  if (query.isPending) return null;
  const refresh = () => void query.refetch();
  return (
    <SettingsCard role="region" aria-label={t("settings:jira.review.title")}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <h3 className="text-sm font-medium">
          {t("settings:jira.review.title")}
        </h3>
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground"
          onClick={refresh}
          disabled={query.isFetching}
        >
          <RefreshCw aria-hidden="true" />
          {t("settings:jira.review.refresh")}
        </Button>
      </div>
      <div className="space-y-2 px-4 py-3">
        {query.isError ? (
          <p role="alert">{t("settings:jira.review.failed")}</p>
        ) : (
          <>
            {!query.data.reviews.length && (
              <p className="text-sm text-muted-foreground">
                {t("settings:jira.review.empty")}
              </p>
            )}
            <ul className="space-y-2">
              {query.data.reviews.map(
                ({
                  id,
                  type,
                  reason,
                  taskId,
                  taskIds,
                  canRetry,
                  candidateKind,
                  verification,
                }) => (
                  <li key={id} className="space-y-2 rounded-md border p-2">
                    <p className="break-all text-sm">
                      <code>{type}</code>
                      {reason && (
                        <>
                          {" "}
                          · <code>{reason}</code>
                        </>
                      )}
                    </p>
                    {taskId && (
                      <p className="break-all text-sm">
                        {t("settings:jira.review.taskId", { taskId })}
                      </p>
                    )}
                    {canVerify && candidateKind && (
                      <JiraReviewCandidate
                        projectId={projectId}
                        pairingId={pairingId}
                        jobId={id}
                        kind={candidateKind}
                        verification={verification}
                        refresh={refresh}
                      />
                    )}
                    <JiraReviewDecision
                      projectId={projectId}
                      pairingId={pairingId}
                      jobId={id}
                      taskIds={taskIds}
                      canRetry={canRetry}
                      verificationPending={
                        verification === "pending" || verification === "running"
                      }
                      refresh={refresh}
                    />
                  </li>
                ),
              )}
            </ul>
            <div className="flex flex-wrap gap-2">
              {after && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAfter(undefined)}
                >
                  {t("settings:jira.review.firstPage")}
                </Button>
              )}
              {query.data.next && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAfter(query.data.next ?? undefined)}
                >
                  {t("settings:jira.bootstrap.nextPage")}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </SettingsCard>
  );
}
