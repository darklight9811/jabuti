import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/features/shell/ui/page-header";
import { CATEGORIES } from "@/features/shell/domain/theme";
import { Logo } from "@/shared/components/logo";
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
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/" title="Home" aria-label="Home" className="mx-auto mb-2 block w-fit">
        <Logo className="size-16" />
      </Link>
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
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
            {c.services.map((s) => (
              <Link key={s.path} to={s.path} className="group grid content-start gap-1.5 rounded-lg p-3 text-foreground transition-colors hover:bg-muted">
                <span className="flex items-center gap-2.5">
                  <ThemeIcon name={s.icon} from={s.a} to={s.b} className="size-5" />
                  <span className="text-base font-semibold">{s.label}</span>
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
