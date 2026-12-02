import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import useGetProjectMembers from "@/hooks/queries/workspace-users/use-get-project-members";
import { JiraChoice } from "./jira-choice";

export function JiraAssigneeMapping({
  workspaceId,
  projectId,
  value,
  onChange,
}: {
  workspaceId: string;
  projectId: string;
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const { data: members = [] } = useGetProjectMembers({
    workspaceId,
    projectId,
  });
  const [account, setAccount] = useState("");
  const [member, setMember] = useState<string | null>(null);
  const id = account.trim();
  const validAccount = /^(?!-1$)[a-zA-Z0-9:_-]{1,128}$/.test(id);
  const selected = Object.values(value);
  const choices = members
    .filter(({ id }) => !selected.includes(id))
    .map(({ id, name, email }) => ({ value: id, label: name || email || id }));
  return (
    <div className="space-y-2">
      <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <label className="space-y-1 text-sm">
          <span>{t("settings:jira.bootstrap.jiraAccountId")}</span>
          <Input
            value={account}
            maxLength={128}
            onChange={(event) => setAccount(event.target.value)}
          />
        </label>
        <JiraChoice
          label={t("settings:jira.bootstrap.kaneoMember")}
          placeholder={t("settings:jira.bootstrap.kaneoMember")}
          value={member}
          setValue={setMember}
          items={choices}
        />
        <Button
          type="button"
          variant="outline"
          disabled={
            !validAccount ||
            !member ||
            Object.hasOwn(value, id) ||
            selected.length >= 100
          }
          onClick={() => {
            if (!member) return;
            onChange({ ...value, [id]: member });
            setAccount("");
            setMember(null);
          }}
        >
          {t("settings:jira.bootstrap.addAssigneeMapping")}
        </Button>
      </div>
      {Object.entries(value).map(([accountId, userId]) => (
        <div
          key={accountId}
          className="flex items-center justify-between gap-2 text-sm"
        >
          <span className="break-all">
            {members.find(({ id }) => id === userId)?.name || userId} ·{" "}
            {accountId}
          </span>
          <Button
            type="button"
            variant="ghost"
            aria-label={t("settings:jira.bootstrap.removeAssigneeMapping", {
              accountId,
            })}
            onClick={() => {
              const next = { ...value };
              delete next[accountId];
              onChange(next);
            }}
          >
            {t("settings:jira.bootstrap.removeMapping")}
          </Button>
        </div>
      ))}
    </div>
  );
}
