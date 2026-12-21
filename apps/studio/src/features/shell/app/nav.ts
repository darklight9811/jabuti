import { CATEGORIES } from "@/features/shell/domain/theme";
import { NAV_HIDDEN, setFlag, useFlag } from "@/shared/lib/flag";

const parse = (raw: string | null): string[] => {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** The paths turned off for the sidebar (Settings > General). */
export const useHiddenPages = () => parse(useFlag(NAV_HIDDEN));
export const setPageShown = (hidden: string[], path: string, shown: boolean) => setFlag(NAV_HIDDEN, JSON.stringify(shown ? hidden.filter((p) => p !== path) : [...new Set([...hidden, path])]));

/** What the sidebar lists: the pages left on, and no category that ends up empty. */
export const useNavCategories = () => {
  const hidden = useHiddenPages();
  return CATEGORIES.map((c) => ({ ...c, services: c.services.filter((s) => !hidden.includes(s.path)) })).filter((c) => c.services.length);
};
