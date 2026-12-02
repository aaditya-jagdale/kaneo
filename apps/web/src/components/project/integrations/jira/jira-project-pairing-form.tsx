import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  listJiraBoards,
  listJiraDestinations,
  reserveJiraProjectPairing,
} from "@/fetchers/jira/project-pairing";
import { listWorkspaceJiraConnections } from "@/fetchers/jira/workspace-connection";
import { HttpError } from "@/lib/http-error";
import { JiraChoice } from "./jira-choice";

const boardAccessErrors: Partial<Record<string, string>> = {
  JIRA_BOARD_PROJECT_DENIED: "settings:jira.pairing.projectAccessDenied",
  JIRA_BOARD_ISSUE_TYPES_DENIED: "settings:jira.pairing.issueTypeAccessDenied",
  JIRA_BOARD_FILTER_DENIED: "settings:jira.pairing.filterAccessDenied",
  JIRA_BOARD_BOARD_DENIED: "settings:jira.pairing.boardAccessDenied",
};

export function JiraProjectPairingForm({
  workspaceId,
  projectId,
  onPaired,
}: {
  workspaceId: string;
  projectId: string;
  onPaired: () => void;
}) {
  const { t } = useTranslation();
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [createBoard, setCreateBoard] = useState(false);
  const [projectKey, setProjectKey] = useState("");
  const [boardId, setBoardId] = useState<string | null>(null);
  const [jiraProjectId, setJiraProjectId] = useState<string | null>(null);
  const [issueTypeId, setIssueTypeId] = useState<string | null>(null);
  const connections = useQuery({
    queryKey: ["jira-workspace-connections", workspaceId],
    queryFn: () => listWorkspaceJiraConnections(workspaceId),
  });
  const boards = useInfiniteQuery({
    queryKey: ["jira-boards", workspaceId, connectionId],
    enabled: !createBoard && connectionId !== null,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      listJiraBoards(workspaceId, connectionId!, pageParam),
    getNextPageParam: (page) => page.nextStartAt ?? undefined,
  });
  const destinations = useQuery({
    queryKey: [
      "jira-destinations",
      workspaceId,
      connectionId,
      boardId,
      jiraProjectId,
    ],
    enabled: !createBoard && connectionId !== null && boardId !== null,
    queryFn: () =>
      listJiraDestinations(
        workspaceId,
        connectionId!,
        boardId!,
        jiraProjectId ?? undefined,
      ),
    placeholderData: (previous, query) =>
      query?.queryKey[2] === connectionId && query.queryKey[3] === boardId
        ? { projects: previous?.projects ?? [], issueTypes: [] }
        : undefined,
  });
  const reserve = useMutation({
    mutationFn: () =>
      reserveJiraProjectPairing(
        projectId,
        createBoard
          ? { connectionId: selectedSite!, projectKey }
          : {
              connectionId: connectionId!,
              jiraBoardId: boardId!,
              jiraProjectId: jiraProjectId!,
              issueTypeId: issueTypeId!,
            },
      ),
    onSuccess: onPaired,
  });
  const sites = connections.data?.filter(({ state }) => state === "active");
  const selectedSite =
    connectionId ??
    (createBoard && sites?.length === 1 ? sites[0]?.id : undefined);
  const ready = createBoard
    ? Boolean(selectedSite && /^[A-Z][A-Z0-9_]{0,49}$/i.test(projectKey.trim()))
    : Boolean(connectionId && boardId && jiraProjectId && issueTypeId);
  const boardAccessError =
    reserve.error instanceof HttpError && reserve.error.code
      ? boardAccessErrors[reserve.error.code]
      : undefined;
  if (connections.isPending)
    return <p role="status">{t("settings:jira.loading")}</p>;
  if (connections.isError)
    return <p role="alert">{t("settings:jira.loadFailed")}</p>;
  if (!sites?.length) return <p>{t("settings:jira.pairing.noSite")}</p>;

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !reserve.isPending) reserve.mutate();
      }}
    >
      <Button
        type="button"
        variant="outline"
        disabled={reserve.isPending}
        onClick={() => {
          reserve.reset();
          setCreateBoard(!createBoard);
        }}
      >
        {createBoard
          ? t("settings:jira.pairing.existingBoard")
          : t("settings:jira.pairing.newBoard")}
      </Button>
      {(!createBoard || sites.length > 1) && (
        <JiraChoice
          label={t("settings:jira.siteLabel")}
          placeholder={t("settings:jira.pairing.select")}
          value={connectionId}
          setValue={(value) => {
            setConnectionId(value);
            setBoardId(null);
            setJiraProjectId(null);
            setIssueTypeId(null);
          }}
          items={sites.map(({ id, siteUrl }) => ({
            value: id,
            label: siteUrl,
          }))}
        />
      )}
      {createBoard ? (
        <Field>
          <FieldLabel>{t("settings:jira.pairing.projectKey")}</FieldLabel>
          <Input
            value={projectKey}
            onChange={(event) => setProjectKey(event.target.value)}
            disabled={reserve.isPending}
            placeholder="SCRUM"
            maxLength={50}
            required
          />
        </Field>
      ) : (
        <>
          <JiraChoice
            label={t("settings:jira.pairing.board")}
            placeholder={t("settings:jira.pairing.select")}
            value={boardId}
            setValue={(value) => {
              setBoardId(value);
              setJiraProjectId(null);
              setIssueTypeId(null);
            }}
            items={
              boards.data?.pages.flatMap((page) =>
                page.boards.map(({ id, name }) => ({
                  value: String(id),
                  label: name,
                })),
              ) ?? []
            }
          />
          {boards.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              disabled={boards.isFetchingNextPage}
              onClick={() => void boards.fetchNextPage()}
            >
              {t("settings:jira.pairing.moreBoards")}
            </Button>
          )}
          <JiraChoice
            label={t("settings:jira.pairing.project")}
            placeholder={t("settings:jira.pairing.select")}
            value={jiraProjectId}
            setValue={(value) => {
              setJiraProjectId(value);
              setIssueTypeId(null);
            }}
            items={
              destinations.data?.projects.map(({ id, name }) => ({
                value: id,
                label: name,
              })) ?? []
            }
          />
          <JiraChoice
            label={t("settings:jira.pairing.issueType")}
            placeholder={t("settings:jira.pairing.select")}
            value={issueTypeId}
            setValue={setIssueTypeId}
            items={
              destinations.data?.issueTypes.map(({ id, name }) => ({
                value: id,
                label: name,
              })) ?? []
            }
          />
        </>
      )}
      {!createBoard && (boards.isFetching || destinations.isFetching) && (
        <p role="status">{t("settings:jira.pairing.loadingChoices")}</p>
      )}
      {((!createBoard && (boards.isError || destinations.isError)) ||
        reserve.isError) && (
        <p role="alert">
          {reserve.error instanceof HttpError &&
          reserve.error.code === "ISSUE_PROVIDER_CONFLICT"
            ? t("settings:jira.pairing.providerConflict")
            : reserve.error instanceof HttpError && reserve.error.status === 409
              ? t("settings:jira.pairing.reservationConflict")
              : createBoard
                ? t(
                    boardAccessError ??
                      "settings:jira.pairing.createBoardFailed",
                  )
                : t("settings:jira.pairing.failed")}
        </p>
      )}
      <Button type="submit" disabled={!ready || reserve.isPending}>
        {createBoard
          ? t("settings:jira.pairing.createBoard")
          : t("settings:jira.pairing.reserve")}
      </Button>
    </form>
  );
}
