import { Link, useNavigate } from "@tanstack/react-router";
import { Globe, LogOut, Search, Settings } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/features/shell/ui/page-header";
import { CATEGORIES } from "@/features/shell/domain/theme";
import { signOut } from "@/features/auth/io/hooks";
import { COMMUNITY_URL } from "@/shared/components/community-link";
import { Logo } from "@/shared/components/logo";
import { ThemeIcon } from "@/shared/components/theme-icon";
import { Input } from "@/shared/ui/input";
import { useRecent } from "@/shared/lib/recent";

const tab = "inline-flex items-center gap-1.5 border-b-2 border-transparent pb-2 font-medium transition-colors hover:border-primary hover:text-foreground [&_svg]:size-4";

/** Every page of the three areas as a card with what it does. The search matches a card's name, description and area. */
export function Services() {
  const [q, setQ] = useState(""),
    go = useNavigate(),
    recent = useRecent(),
    words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = CATEGORIES.map((c) => ({
    ...c,
    services: c.services.filter((s) => words.every((w) => `${s.label} ${s.desc} ${c.label}`.toLowerCase().includes(w))),
  })).filter((c) => c.services.length);
  const all = CATEGORIES.flatMap((c) => c.services),
    back = recent.map((p) => all.find((s) => s.path === p)).filter((s) => !!s);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/" title="Home" aria-label="Home" className="mx-auto mb-2 block w-fit">
        <Logo className="size-16" />
      </Link>
      <PageHeader crumbs={[]} title="Services" description="Everything the studio does, by area. Pick one to open it." />
      <nav className="mx-auto flex w-fit items-center gap-6 border-b text-sm text-muted-foreground">
        <Link to="/settings" className={tab}>
          <Settings /> Settings
        </Link>
        <a href={COMMUNITY_URL} target="_blank" rel="noreferrer" className={tab}>
          <Globe /> Community website
        </a>
        <button onClick={() => void signOut()} className={tab}>
          <LogOut /> Sign out
        </button>
      </nav>
      <div className="relative mx-auto max-w-xl">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          autoFocus
          className="h-12 rounded-xl pl-12 text-base"
          placeholder="Search services, or press Enter to open the first match"
          aria-label="Search services"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            const hits = shown.flatMap((c) => c.services),
              first = hits.find((s) => words.every((w) => s.label.toLowerCase().includes(w))) ?? hits[0]; // a name match beats a description match
            if (e.key === "Enter" && first) void go({ to: first.path });
          }}
        />
      </div>
      {!words.length && back.length > 0 && (
        <section className="mx-auto flex max-w-xl flex-wrap items-center justify-center gap-2">
          <span className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">Recent</span>
          {back.map((s) => (
            <Link key={s.path} to={s.path} className="flex items-center gap-2 rounded-full px-3 py-1.5 text-sm hover:bg-muted">
              <ThemeIcon name={s.icon} from={s.a} to={s.b} className="size-4" /> {s.label}
            </Link>
          ))}
        </section>
      )}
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
