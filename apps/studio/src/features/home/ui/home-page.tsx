import { PageHeader } from "@/features/shell/ui/page-header";
import { Link } from "@tanstack/react-router";
import { Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { LineChart } from "@/shared/components/charts";
import { CommunityLink } from "@/shared/components/community-link";
import { mixtures } from "@/features/workspace/io/collections";
import { useServerState } from "@/features/workspace/io/hooks";
import { useDatasets } from "@/features/datasets/io/hooks";
import { useJob } from "@/features/training/io/hooks";
import { Training } from "@/features/training/ui/training-page";
import { Try } from "@/features/evals/domain/schemas";
import { useEvals } from "@/features/evals/io/hooks";
import { Evaluation } from "@/features/evals/ui/evals-page";
import { usePerf } from "@/features/performance/io/hooks";
import { themeOf } from "@/features/shell/domain/theme";
import { ThemeIcon } from "@/shared/components/theme-icon";

const size = (n: number) => (n < 1e6 ? `${Math.max(0, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const num = (n: number) => n.toLocaleString();

function Stat({ to, title, value, sub }: { to: string; title: string; value: string; sub?: string }) {
  const t = themeOf(to),
    sv = t?.service;
  return (
    <Link to={to}>
      <Card
        className="relative h-full overflow-hidden transition-colors hover:bg-accent/40"
        style={sv ? { borderColor: `${sv.a}55`, background: `linear-gradient(150deg, ${sv.a}24, ${sv.b}0d 55%, transparent)` } : undefined}
      >
        {sv && <span className="absolute inset-x-0 top-0 h-1" style={{ background: `linear-gradient(90deg, ${sv.a}, ${sv.b})` }} />}
        <CardHeader className="pb-1">
          <CardDescription className="flex items-center gap-1.5 text-xs tracking-wide uppercase">
            {sv && <ThemeIcon name={sv.icon} from={sv.a} to={sv.b} />} {title}
          </CardDescription>
          <CardTitle className="text-3xl font-bold tabular-nums">{value}</CardTitle>
        </CardHeader>
        {sub && <CardContent className="text-xs text-muted-foreground">{sub}</CardContent>}
      </Card>
    </Link>
  );
}

const Bars = ({ label, value, max, text }: { label: string; value: number; max: number; text: string }) => (
  <div className="grid gap-1">
    <div className="flex justify-between gap-2 text-sm">
      <span className="truncate font-mono">{label}</span>
      <span className="shrink-0 text-muted-foreground">{text}</span>
    </div>
    <div className="h-2 rounded bg-muted">
      <div className="h-2 rounded bg-primary" style={{ width: `${Math.max(2, (value / max) * 100)}%` }} />
    </div>
  </div>
);

/** Where things stand: data, models, training, evaluation, speed. Every card links to its page. */
export function Home() {
  const state = useServerState(),
    sets = useDatasets();
  const job = useJob();
  const ev = useEvals(),
    perf = usePerf();
  const err = state.error ?? sets.error;
  const d = sets.data ?? [],
    s = state.data,
    j = job.data;
  const entries = d.reduce((a, x) => a + (x.entries ?? 0), 0),
    bytes = d.reduce((a, x) => a + (x.bytes ?? 0), 0);
  const folders = d.filter((x) => x.kind === "folder").length;
  const run = perf.data?.runs.at(-1),
    tasks = ev.data?.tasks.length ?? 0,
    scored = new Set(ev.data?.results.map((r) => r.ckpt)).size;
  const loss = j?.history.at(-1);
  const top = d
    .slice()
    .sort((x, y) => (y.bytes ?? 0) - (x.bytes ?? 0))
    .slice(0, 8);
  const by = new Map<string, number[]>();
  for (const r of ev.data?.results ?? []) if (r.score != null) by.set(r.ckpt, [...(by.get(r.ckpt) ?? []), r.score]);
  const avg = [...by]
    .map(([c, v]) => [c, v.reduce((p, q) => p + q, 0) / v.length] as [string, number])
    .sort((x, y) => y[1] - x[1])
    .slice(0, 8);
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Home" }]} title="Home" description={"Where the project stands."} />
      {err && (
        <p className="text-sm text-destructive">
          Model server unreachable: {err.message}. Start it with <code>bun run serve</code>.
        </p>
      )}
      <h2 className="text-xs font-medium tracking-widest text-muted-foreground uppercase">At a glance</h2>
      <section className="-mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat to="/entries" title="Datasets" value={num(d.length)} sub={`${num(entries)} entries · ${size(bytes)}${d.length > folders ? ` · ${d.length - folders} not folders` : ""}`} />
        <Stat to="/mixtures" title="Mixtures" value={num(s?.workspace.mixtures.length ?? 0)} sub="how datasets are blended for training" />
        <Stat to="/tokenizers" title="Tokenizers" value={num(s?.tokenizers.length ?? 0)} sub={`${s?.tokenizers.filter((t) => t.id.startsWith("custom/")).length ?? 0} trained by you`} />
        <Stat
          to="/models"
          title="Models"
          value={num((s?.runs.length ?? 0) + (s?.adapters.length ?? 0))}
          sub={`${s?.runs.length ?? 0} runs · ${s?.adapters.length ?? 0} adapters · ${s?.bases.length ?? 0} base`}
        />
        <Stat to="/evals" title="Evaluation" value={`${scored} scored`} sub={`${tasks} task(s)${ev.data?.queue.length ? ` · ${ev.data.queue.length} waiting for a rating` : ""}`} />
        <Stat
          to="/performance"
          title="Last run speed"
          value={run ? `${run.tokensPerSec.toFixed(0)} tok/s` : "–"}
          sub={run ? `${run.label} · ${run.workers} worker(s) · ${run.verdict}` : "no recorded run yet"}
        />
        <Stat to="/performance" title="Recorded runs" value={num(perf.data?.runs.length ?? 0)} sub="in the performance history" />
        <Stat to="/generate" title="Generate" value="Try a model" sub="write a prompt, read the continuation" />
      </section>
      <Card>
        <CardHeader>
          <CardTitle className="text-primary">Train together, learn together</CardTitle>
          <CardDescription>
            See which settings worked in runs people shared anonymously: recipes to start from, training totals and the extra workers lent. Owners choose whether to share theirs in Settings.{" "}
            <CommunityLink />
          </CardDescription>
        </CardHeader>
      </Card>
      <h2 className="text-xs font-medium tracking-widest text-muted-foreground uppercase">Trends</h2>
      <div className="-mt-3 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Data by dataset</CardTitle>
            <CardDescription>Size on disk, largest first.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {top.length === 0 && <p className="text-sm text-muted-foreground">No datasets yet.</p>}
            {top.map((x) => (
              <Bars key={x.id} label={x.id} value={x.bytes ?? 0} max={top[0]!.bytes || 1} text={`${size(x.bytes ?? 0)} · ${num(x.entries ?? 0)} entries`} />
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Speed per run</CardTitle>
            <CardDescription>Tokens per second of each recorded run, oldest to newest.</CardDescription>
          </CardHeader>
          <CardContent>
            {(perf.data?.runs.length ?? 0) > 1 ? (
              <LineChart values={perf.data!.runs.map((r) => r.tokensPerSec)} label="tokens/s" />
            ) : (
              <p className="text-sm text-muted-foreground">Needs at least two recorded runs.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Evaluation scores</CardTitle>
            <CardDescription>Average score per model across tasks.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {avg.length === 0 && <p className="text-sm text-muted-foreground">Nothing evaluated yet.</p>}
            {avg.map(([c, v]) => (
              <Bars key={c} label={c} value={v} max={Math.max(1, ...avg.map((x) => x[1]))} text={v.toFixed(3)} />
            ))}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-primary">
            Training<Badge variant="secondary">{!j ? "idle" : j.done ? "finished" : "running"}</Badge>
          </CardTitle>
          <CardDescription>
            {j ? (
              `step ${j.step}/${j.steps} · ${j.workers} worker(s) · ${j.strategy}${loss !== undefined ? ` · loss ${loss.toFixed(3)}` : ""}`
            ) : (
              <>
                No run in this session.{" "}
                <Link to="/training" className="underline">
                  Start one
                </Link>
                .
              </>
            )}
          </CardDescription>
        </CardHeader>
        {j && j.history.length > 1 && (
          <CardContent>
            <LineChart values={j.history} at={j.at} label="loss" />
          </CardContent>
        )}
      </Card>
    </div>
  );
}
