import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function JiraChoice({
  label,
  placeholder,
  value,
  setValue,
  items,
}: {
  label: string;
  placeholder: string;
  value: string | null;
  setValue: (value: string | null) => void;
  items: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel id={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={setValue}
        disabled={items.length === 0}
      >
        <SelectTrigger aria-labelledby={id}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectPopup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </Field>
  );
}
