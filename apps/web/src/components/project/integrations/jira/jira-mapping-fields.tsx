import { useTranslation } from "react-i18next";
import {
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { JiraChoice } from "./jira-choice";

export function JiraMappingFields<Value extends string>({
  id,
  title,
  sources,
  options,
  value,
  onChange,
}: {
  id: string;
  title: string;
  sources: { id: string; label: string }[];
  options: { value: Value; label: string }[];
  value: Record<string, Value>;
  onChange: (next: Record<string, Value>) => void;
}) {
  const { t } = useTranslation();
  if (!sources.length || !options.length) return null;
  const unmapped = t("settings:jira.bootstrap.unmappedStatus");
  return (
    <AccordionItem value={id}>
      <AccordionTrigger className="text-muted-foreground hover:text-foreground data-panel-open:text-foreground">
        {title}
      </AccordionTrigger>
      <AccordionPanel className="space-y-2 [&_[data-slot=field]]:grid [&_[data-slot=field]]:grid-cols-2 [&_[data-slot=field]]:items-center">
        {sources.map(({ id, label }) => (
          <JiraChoice
            key={id}
            label={label}
            placeholder={unmapped}
            value={value[id] ?? ""}
            items={[
              { value: "", label: unmapped },
              ...options.filter(
                (option) =>
                  value[id] === option.value ||
                  !Object.values(value).includes(option.value),
              ),
            ]}
            setValue={(selection) => {
              const next = { ...value };
              const match = options.find(
                (option) => option.value === selection,
              );
              if (match) next[id] = match.value;
              else delete next[id];
              onChange(next);
            }}
          />
        ))}
      </AccordionPanel>
    </AccordionItem>
  );
}
