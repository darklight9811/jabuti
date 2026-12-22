import { Err } from "@/shared/components/bits";
import { Select } from "@/shared/ui/select";
import { useOpenRouterModels } from "@/features/openrouter/io/hooks";

/** A pick from the models OpenRouter offers now. `none` is what choosing no model is called. */
export function ModelSelect({ value, onChange, none, label }: { value: string; onChange: (v: string) => void; none: string; label: string }) {
  const models = useOpenRouterModels(),
    list = models.data?.models ?? [];
  return (
    <>
      <Select className="h-9" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} disabled={models.isPending}>
        <option value="">{models.isPending ? "Loading models..." : none}</option>
        {/* a saved model the list no longer has stays visible */}
        {value && !list.some((m) => m.id === value) && <option value={value}>{value}</option>}
        {list.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </Select>
      <Err m={models} />
    </>
  );
}
