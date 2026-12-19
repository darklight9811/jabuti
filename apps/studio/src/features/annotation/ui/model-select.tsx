import { NativeSelect } from "@/shared/ui/native-select";
import { useModelChoices } from "@/features/annotation/io/hooks";

export const ModelSelect = ({ value, onChange }: { value: string; onChange: (e: { target: { value: string } }) => void }) => (
  <NativeSelect className="h-9" value={value} onChange={onChange}>
    {useModelChoices().map(([v, t]) => (
      <option key={v} value={v}>
        {t}
      </option>
    ))}
  </NativeSelect>
);
