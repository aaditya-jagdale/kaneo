import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { verifyJiraReviewCandidate } from "@/fetchers/jira/project-pairing";

export function JiraReviewCandidate({
  projectId,
  pairingId,
  jobId,
  kind,
  verification,
  refresh,
}: {
  projectId: string;
  pairingId: string;
  jobId: string;
  kind: "issue" | "comment";
  verification: "pending" | "running" | "done" | "failed" | null;
  refresh: () => void;
}) {
  const { t } = useTranslation();
  const [candidate, setCandidate] = useState("");
  const mutation = useMutation({
    mutationFn: (id: string) =>
      verifyJiraReviewCandidate(projectId, pairingId, jobId, id),
    onSuccess: () => {
      setCandidate("");
      refresh();
    },
  });
  const candidateId = candidate.trim();
  const working = verification === "pending" || verification === "running";
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (/^[1-9]\d{0,19}$/.test(candidateId) && !working)
          mutation.mutate(candidateId);
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          <span>
            {kind === "issue"
              ? t("settings:jira.review.issueId")
              : t("settings:jira.review.commentId")}
          </span>
          <Input
            value={candidate}
            onChange={(event) => setCandidate(event.target.value)}
            inputMode="numeric"
            maxLength={20}
          />
        </label>
        <Button
          type="submit"
          variant="outline"
          disabled={
            working ||
            mutation.isPending ||
            !/^[1-9]\d{0,19}$/.test(candidateId)
          }
        >
          {t("settings:jira.review.verify")}
        </Button>
      </div>
      {(working || (mutation.isSuccess && verification === null)) && (
        <p role="status" className="text-sm">
          {t("settings:jira.review.verifying")}
        </p>
      )}
      {(verification === "done" || verification === "failed") &&
        !mutation.isPending && (
          <p role="status" className="text-sm">
            {t("settings:jira.review.unresolved")}
          </p>
        )}
      {mutation.isError && (
        <p role="alert" className="text-sm">
          {t("settings:jira.review.failed")}
        </p>
      )}
    </form>
  );
}
