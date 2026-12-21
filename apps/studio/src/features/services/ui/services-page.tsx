import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/features/shell/ui/page-header";
import { CATEGORIES } from "@/features/shell/domain/theme";
import { ThemeIcon } from "@/shared/components/theme-icon";
import { Input } from "@/shared/ui/input";

/** Every page of the three areas as a card with what it does. The search matches a card's name, description and area. */
export function Services() {
  const [q, setQ] = useState(""),
    words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = CATEGORIES.map((c) => ({
    ...c,
    services: c.services.filter((s) => words.every((w) => `${s.label} ${s.desc} ${c.label}`.toLowerCase().includes(w))),
  })).filter((c) => c.services.length);
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Services" }]} title="Services" description="Everything the studio does, by area. Pick one to open it." />
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" autoFocus className="h-10 pl-9" placeholder="Search services" aria-label="Search services" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">No service matches that search.</p>}
      {shown.map((c) => (
        <section key={c.id} className="grid gap-3">
          <h2 className="flex items-center gap-2 text-xs font-semibold tracking-widest uppercase" style={{ color: c.color }}>
            <ThemeIcon name={c.icon} from={c.services[0]!.a} to={c.services.at(-1)!.b} className="size-5" /> {c.label}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {c.services.map((s) => (
              <Link
                key={s.path}
                to={s.path}
                className="group relative grid content-start gap-3 overflow-hidden rounded-xl border p-4 pt-5 text-foreground transition-transform hover:-translate-y-0.5"
                style={{ borderColor: `${s.a}55`, background: `linear-gradient(150deg, ${s.a}24, ${s.b}0d 55%, transparent)` }}
              >
                <span className="absolute inset-x-0 top-0 h-1" style={{ background: `linear-gradient(90deg, ${s.a}, ${s.b})` }} />
                <span className="flex items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl border" style={{ background: `linear-gradient(135deg, ${s.a}33, ${s.b}1a)`, borderColor: `${s.a}66` }}>
                    <ThemeIcon name={s.icon} from={s.a} to={s.b} className="size-6" />
                  </span>
                  <span className="text-lg font-semibold">{s.label}</span>
                </span>
                <span className="text-sm leading-relaxed text-muted-foreground">{s.desc}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
