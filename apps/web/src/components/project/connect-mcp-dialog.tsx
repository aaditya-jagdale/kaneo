import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyValueButton } from "@/components/project/code-hosting/copy-value-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getApiUrl } from "@/fetchers/get-api-url";

export function ConnectMcpDialog() {
  const { t } = useTranslation();
  const [client, setClient] = useState<keyof typeof setup>("cursor");
  const url = new URL(getApiUrl("mcp"), window.location.origin).href;
  const shellUrl = "'" + url.replaceAll("'", "'\\''") + "'";
  const setup = {
    cursor: JSON.stringify({ mcpServers: { kaneo: { url } } }, null, 2),
    claude: `claude mcp add --transport http --scope project kaneo ${shellUrl}`,
    codex: `codex mcp add kaneo --url ${shellUrl} && codex mcp login kaneo`,
    copilot: JSON.stringify(
      { servers: { kaneo: { type: "http", url } } },
      null,
      2,
    ),
  };
  const clients = [
    { value: "cursor", label: "Cursor" },
    { value: "claude", label: "Claude Code" },
    { value: "codex", label: "Codex" },
    { value: "copilot", label: "GitHub Copilot (VS Code)" },
  ] as const;

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="ml-auto shrink-0" />
        }
      >
        {t("common:connectMcp.title")}
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("common:connectMcp.title")}</DialogTitle>
          <DialogDescription>
            {t("common:connectMcp.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-xs">{url}</code>
            <CopyValueButton
              value={url}
              label={t("common:connectMcp.copyUrl")}
            />
          </div>
          <Select
            items={clients}
            value={client}
            onValueChange={(value) => value && setClient(value)}
          >
            <SelectTrigger aria-label={t("common:connectMcp.client")}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {clients.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <p className="text-sm text-muted-foreground">
            {t(`common:connectMcp.${client}`)}
          </p>
          <div className="flex items-start gap-2">
            <pre className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted p-3 text-xs">
              <code>{setup[client]}</code>
            </pre>
            <CopyValueButton
              value={setup[client]}
              label={t("common:connectMcp.copy")}
            />
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
