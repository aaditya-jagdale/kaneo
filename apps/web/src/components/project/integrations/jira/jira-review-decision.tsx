import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { decideJiraProjectReview } from "@/fetchers/jira/project-pairing";
import { JiraChoice } from "./jira-choice";

export function JiraReviewDecision({
  projectId,
  pairingId,
  jobId,
  taskIds,
  canRetry,
  verificationPending,
  refresh,
}: {
  projectId: string;
  pairingId: string;
  jobId: string;
  taskIds: string[];
  canRetry: boolean;
  verificationPending: boolean;
  refresh: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const taskId = taskIds.includes(selected ?? "")
    ? (selected ?? undefined)
    : undefined;
  const decision = useMutation({
    mutationFn: (action: "retry" | "discard") =>
      decideJiraProjectReview(projectId, pairingId, jobId, action, taskId),
    onSuccess: () => {
      setSelected(null);
      setAcknowledged(false);
      refresh();
    },
  });
  const unavailable =
    verificationPending ||
    decision.isPending ||
    (taskIds.length > 0 && !taskId);
  return (
    <div className="space-y-2">
      {taskIds.length > 0 && (
        <JiraChoice
          label={t("settings:jira.review.batchTask")}
          placeholder={t("settings:jira.review.batchTask")}
          value={taskId ?? null}
          setValue={(id) => {
            setSelected(id);
            setAcknowledged(false);
          }}
          items={taskIds.map((id) => ({ value: id, label: id }))}
        />
      )}
      {canRetry && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={acknowledged} onCheckedChange={setAcknowledged} />
          <span>{t("settings:jira.review.duplicateWarning")}</span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {canRetry && (
          <Button
            type="button"
            variant="outline"
            disabled={unavailable || !acknowledged}
            onClick={() => decision.mutate("retry")}
          >
            {t("settings:jira.review.retry")}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          disabled={unavailable}
          onClick={() => decision.mutate("discard")}
        >
          {t("settings:jira.review.discard")}
        </Button>
      </div>
      {decision.isError && (
        <p role="alert" className="text-sm">
          {t("settings:jira.review.failed")}
        </p>
      )}
    </div>
  );
}
