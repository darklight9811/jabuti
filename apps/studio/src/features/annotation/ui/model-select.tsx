import { Select } from "@/shared/ui/select";
import { useModelChoices } from "@/features/annotation/io/hooks";

export const ModelSelect = ({ value, onChange }: { value: string; onChange: (e: { target: { value: string } }) => void }) => (
  <Select className="h-9" value={value} onChange={onChange}>
    {useModelChoices().map(([v, t]) => (
      <option key={v} value={v}>
        {t}
      </option>
    ))}
  </Select>
);
