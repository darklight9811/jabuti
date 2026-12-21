import { Select } from "@/shared/ui/select";
import { LANGS, lang, setLang, type Lang } from "./translate";

export function LanguageSelect() {
  return (
    <Select className="h-9 w-40" aria-label="Interface language" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
      {Object.entries(LANGS).map(([id, name]) => (
        <option key={id} value={id} translate="no">
          {name}
        </option>
      ))}
    </Select>
  );
}
