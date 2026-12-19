import { NativeSelect } from "@/shared/ui/native-select";
import { LANGS, lang, setLang, type Lang } from "./translate";

export function LanguageSelect() {
  return (
    <NativeSelect className="h-9 w-40" aria-label="Interface language" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
      {Object.entries(LANGS).map(([id, name]) => (
        <option key={id} value={id} translate="no">
          {name}
        </option>
      ))}
    </NativeSelect>
  );
}
