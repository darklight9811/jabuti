import { setPageShown, useHiddenPages } from "@/features/shell/app/nav";
import { CATEGORIES } from "@/features/shell/domain/theme";
import { Panel } from "@/features/settings/ui/panel";

/** Which pages the sidebar lists. A whole area disappears from it when none of its pages is ticked; the services page still shows everything. */
export function SidebarPages() {
  const hidden = useHiddenPages();
  return (
    <Panel title="Sidebar" note="Choose the pages the sidebar lists. An area with no page left is removed from it. The Services page still lists everything.">
      {CATEGORIES.map((c) => (
        <div key={c.id} className="grid gap-2">
          <h4 className="text-xs font-semibold tracking-widest uppercase" style={{ color: c.color }}>
            {c.label}
          </h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {c.services.map((s) => (
              <label key={s.path} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={!hidden.includes(s.path)} onChange={(e) => setPageShown(hidden, s.path, e.target.checked)} />
                {s.label}
              </label>
            ))}
          </div>
        </div>
      ))}
    </Panel>
  );
}
