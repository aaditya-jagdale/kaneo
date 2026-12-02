import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { verifyJiraTaskAccess } from "@/fetchers/jira/task-access";

export function JiraTaskAccess({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const access = useMutation({
    mutationFn: () => verifyJiraTaskAccess(projectId, taskId),
    onSuccess: async ({ status }) => {
      if (status === "visible")
        await Promise.all([
          client.invalidateQueries({ queryKey: ["task", taskId] }),
          client.invalidateQueries({ queryKey: ["tasks", projectId] }),
          client.invalidateQueries({ queryKey: ["activities", taskId] }),
          client.invalidateQueries({ queryKey: ["comments", taskId] }),
        ]);
    },
  });
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={access.isPending}
        onClick={() => access.mutate()}
      >
        {t("tasks:jiraAccess.verify")}
      </Button>
      {access.data?.status === "pending" && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("tasks:jiraAccess.pending")}
        </p>
      )}
      {(access.isError || access.data?.status === "unavailable") && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("tasks:jiraAccess.unavailable")}
        </p>
      )}
    </>
  );
}
