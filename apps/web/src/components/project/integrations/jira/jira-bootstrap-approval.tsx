import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  approveJiraProjectBootstrap,
  type JiraPriorityMapping,
  previewJiraProjectBootstrap,
} from "@/fetchers/jira/project-pairing";
import { JiraAssigneeMapping } from "./jira-assignee-mapping";
import { JiraMappingFields } from "./jira-mapping-fields";

export function JiraBootstrapApproval({
  projectId,
  workspaceId,
  pairingId,
  resuming = false,
  onApproved,
}: {
  projectId: string;
  workspaceId: string;
  pairingId: string;
  resuming?: boolean;
  onApproved: () => void;
}) {
  const { t } = useTranslation();
  const [cursor, setCursor] = useState<{
    nextPageToken?: string;
    afterTaskId?: string;
  }>({});
  const [jiraApproved, setJiraApproved] = useState(false);
  const [kaneoApproved, setKaneoApproved] = useState(false);
  const [editedStatuses, setStatusMapping] = useState<Record<string, string>>();
  const [editedPriorities, setPriorityMapping] =
    useState<JiraPriorityMapping>();
  const [editedAssignees, setAssigneeMapping] =
    useState<Record<string, string>>();
  const preview = useQuery({
    queryKey: [
      "jira-bootstrap-preview",
      projectId,
      pairingId,
      resuming,
      cursor,
    ],
    queryFn: () => previewJiraProjectBootstrap(projectId, pairingId, cursor),
  });
  const statusMapping =
    editedStatuses ?? preview.data?.savedStatusMapping ?? {};
  const priorityMapping =
    editedPriorities ?? preview.data?.savedPriorityMapping ?? {};
  const assigneeMapping =
    editedAssignees ?? preview.data?.savedAssigneeMapping ?? {};
  const approval = useMutation({
    mutationFn: (scopeHash: string) =>
      approveJiraProjectBootstrap(
        projectId,
        pairingId,
        scopeHash,
        statusMapping,
        priorityMapping,
        assigneeMapping,
      ),
    onSuccess: onApproved,
  });

  if (preview.isPending)
    return <p role="status">{t("settings:jira.pairing.loadingChoices")}</p>;
  if (preview.isError)
    return (
      <div className="space-y-2">
        <p role="alert">{t("settings:jira.pairing.failed")}</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => void preview.refetch()}
        >
          {t("settings:jira.bootstrap.retryPreview")}
        </Button>
      </div>
    );
  const { issues, tasks, nextPageToken, nextTaskId } = preview.data;
  return (
    <form
      className="space-y-4 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (jiraApproved && kaneoApproved)
          approval.mutate(preview.data.scopeHash);
      }}
    >
      <SettingsCard>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
          <h3 className="text-sm font-medium">
            {t("settings:jira.bootstrap.preview")}
          </h3>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground"
            loading={preview.isFetching}
            onClick={() => void preview.refetch()}
          >
            <RefreshCw aria-hidden="true" />
            {t("settings:jira.bootstrap.refreshPreview")}
          </Button>
        </div>
        <Accordion defaultValue={["incoming"]} className="px-4">
          <AccordionItem value="incoming">
            <AccordionTrigger className="text-muted-foreground hover:text-foreground data-panel-open:text-foreground">
              {t(
                resuming
                  ? "settings:jira.bootstrap.resumeIncoming"
                  : "settings:jira.bootstrap.incoming",
              )}
            </AccordionTrigger>
            <AccordionPanel className="text-foreground">
              {issues.length ? (
                <ul className="space-y-1 wrap-anywhere">
                  {issues.map(({ id, key, title }) => (
                    <li key={id}>
                      <span className="mr-2 font-mono text-xs text-muted-foreground">
                        {key}
                      </span>{" "}
                      {title}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {t("settings:jira.bootstrap.noCandidates")}
                </p>
              )}
            </AccordionPanel>
          </AccordionItem>
        </Accordion>
        <div className="space-y-3 px-4 py-3 text-sm">
          <h4 className="font-medium">
            {t(
              resuming
                ? "settings:jira.bootstrap.resumeOutgoing"
                : "settings:jira.bootstrap.outgoing",
            )}
          </h4>
          {tasks.length ? (
            <ul className="space-y-1 wrap-anywhere">
              {tasks.map(({ id, title }) => (
                <li key={id}>{title}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {t("settings:jira.bootstrap.noCandidates")}
            </p>
          )}
        </div>
        {(nextPageToken || nextTaskId) && (
          <div className="px-4 py-2">
            <Button
              variant="outline"
              onClick={() =>
                setCursor({
                  nextPageToken: nextPageToken ?? cursor.nextPageToken,
                  afterTaskId: nextTaskId ?? cursor.afterTaskId,
                })
              }
            >
              {t("settings:jira.bootstrap.nextPage")}
            </Button>
          </div>
        )}
      </SettingsCard>
      <SettingsCard>
        <h3 className="px-4 py-3 text-sm font-medium">
          {t("settings:jira.bootstrap.mappings")}
        </h3>
        <Accordion multiple className="px-4">
          <JiraMappingFields
            id="status"
            title={t("settings:jira.bootstrap.statusMapping")}
            sources={preview.data.jiraStatuses.map(
              ({ id, columnName }, index) => ({
                id,
                label:
                  columnName ||
                  t("settings:jira.bootstrap.numericStatus", {
                    index: index + 1,
                  }),
              }),
            )}
            options={preview.data.kaneoColumns.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            value={statusMapping}
            onChange={setStatusMapping}
          />
          <JiraMappingFields
            id="priority"
            title={t("settings:jira.bootstrap.priorityMapping")}
            sources={preview.data.jiraPriorities.map(({ id, name }) => ({
              id,
              label: name,
            }))}
            options={preview.data.kaneoPriorities.map((priority) => ({
              value: priority,
              label: t(`tasks:priority.${priority}`),
            }))}
            value={priorityMapping}
            onChange={setPriorityMapping}
          />
          <AccordionItem value="assignees">
            <AccordionTrigger className="text-muted-foreground hover:text-foreground data-panel-open:text-foreground">
              {t("settings:jira.bootstrap.assigneeMapping")}
            </AccordionTrigger>
            <AccordionPanel keepMounted>
              <JiraAssigneeMapping
                workspaceId={workspaceId}
                projectId={projectId}
                value={assigneeMapping}
                onChange={setAssigneeMapping}
              />
            </AccordionPanel>
          </AccordionItem>
          <AccordionItem value="labels">
            <AccordionTrigger className="text-muted-foreground hover:text-foreground data-panel-open:text-foreground">
              {t("settings:jira.bootstrap.labels")}
            </AccordionTrigger>
            <AccordionPanel>
              {t("settings:jira.bootstrap.labelOwnership")}
            </AccordionPanel>
          </AccordionItem>
        </Accordion>
      </SettingsCard>
      <SettingsCard>
        <div className="space-y-3 px-4 py-3">
          <h3 className="text-sm font-medium">
            {t("settings:jira.bootstrap.confirmAccess")}
          </h3>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={kaneoApproved}
              onCheckedChange={setKaneoApproved}
            />
            <span>{t("settings:jira.bootstrap.kaneoAudience")}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={jiraApproved}
              onCheckedChange={setJiraApproved}
            />
            <span>{t("settings:jira.bootstrap.jiraAudience")}</span>
          </label>
          {approval.isError && (
            <p role="alert">{t("settings:jira.pairing.failed")}</p>
          )}
          <div className="flex justify-end">
            <Button
              type="submit"
              loading={approval.isPending}
              disabled={
                !jiraApproved ||
                !kaneoApproved ||
                approval.isPending ||
                approval.isSuccess
              }
            >
              {resuming
                ? t("settings:jira.bootstrap.resume")
                : t("settings:jira.bootstrap.approve")}
            </Button>
          </div>
        </div>
      </SettingsCard>
    </form>
  );
}
