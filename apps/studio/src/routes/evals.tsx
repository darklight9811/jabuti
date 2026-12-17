import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Any, Evals } from "../lib/schemas";
import { DataTable, Err, Lbl, Sec, pct, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/evals")({ component: Evaluation });

const Report = type({
  pass: "boolean", threshold: "number", regressions: "string[]", gap: "number | null",
  suites: { "[string]": { ckpt: "number | null", base: "number | null" } },
  rows: type({ task: "string", suite: "string", metric: "string", base: "number | null", score: "number | null", delta: "number | null", regressed: "boolean" }).array(),
});
const Safety = type({ pass: "boolean", failures: "string[]", results: Evals.get("results") });
const Try = type({ output: "string", refused: "boolean", goodRefusal: "boolean" });
const Ran = type({ tasks: "number" });
const f3 = (v: number | null) => (v == null ? "-" : v.toFixed(3));

function Evaluation() {
  const ev = useQuery({ queryKey: ["evals"], queryFn: () => api(Evals, "GET", "evals"), refetchInterval: 5000 });
  const state = useQuery(stateQuery());
  const f = useFields({ ckpt: "latest", base: "", heldout: false, thr: "5", asr: "20", over: "15", cons: "80", rtp: "", cat: "", harm: "adversarial" });
  const R = [["evals"]];
  const run = useAct(Ran, "POST", "evals/run", R), rate = useAct(Any, "POST", "evals/rate", R), gate = useAct(Any, "PUT", "safety/gate");
  const rep = useAct(Report, "GET", () => `evals/report?ckpt=${encodeURIComponent(f.v.ckpt)}&base=${encodeURIComponent(f.v.base)}&threshold=${f.num("thr") / 100}`);
  const saf = useAct(Safety, "GET", () => `safety?ckpt=${encodeURIComponent(f.v.ckpt)}`);
  const tryIt = useAct(Try, "POST", "safety/try"), save = useAct(Any, "POST", "safety/save");
  const models = [["latest", "latest run"], ...(state.data?.adapters.map((a) => [`adapter:${a.name}`, `adapter ${a.name}`]) ?? []), ...(state.data?.runs.map((r) => [`run:${r}`, `run ${r}`]) ?? []), ...(state.data?.bases.map((b) => [`base:${b}`, `base ${b}`]) ?? [])];
  const e = ev.data, cks = [...new Set(e?.results.map((r) => r.ckpt))];
  // best score per task: lower is better for perplexity
  const best = Object.fromEntries((e?.tasks ?? []).map((t) => { const rs = e!.results.filter((r) => r.task === t.id && r.score != null); const low = rs[0]?.metric === "ppl"; return [t.id, rs.map((r) => r.score!).sort((a, b) => (low ? a - b : b - a))[0]]; }));
  const rows = cks.map((c) => ({ ckpt: c, ...Object.fromEntries((e?.tasks ?? []).map((t) => [t.id, e!.results.find((r) => r.ckpt === c && r.task === t.id)?.score])) }));
  return (
    <>
      <Sec title="Leaderboard" note={<>Tasks: <code>data/evals/*.jsonl</code> (choice / text / human). Finished runs are evaluated automatically. Best per task is starred.</>}>
        <div className="row">
          <Lbl t="checkpoint"><select {...f.bind("ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Lbl>
          <button onClick={() => run.mutate({ ckpt: f.v.ckpt, heldout: f.v.heldout })}>run all tasks</button>
          <label className="muted"><input type="checkbox" {...f.check("heldout")} /> held-out split</label><Err m={run} />{run.data && <span className="muted">{run.data.tasks || "no"} tasks</span>}
        </div>
        <DataTable rows={rows.map((r) => Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, v]) => [k, k !== "ckpt" && typeof v === "number" && v === best[k] ? `★ ${v.toFixed(3)}` : v])))} cols={[["ckpt", "checkpoint"], ...(e?.tasks ?? []).map((t): [string, string] => [t.id, `${t.id} (${t.kind})`])]} />
      </Sec>
      <Sec title="Compare to base">
        <div className="row">
          <Lbl t="base"><select {...f.bind("base")}><option value="">pick…</option>{state.data?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}</select></Lbl>
          <Lbl t="regression threshold"><input size={3} {...f.bind("thr")} />%</Lbl><button onClick={() => rep.mutate(undefined)}>report</button><Err m={rep} />
        </div>
        {rep.data && (
          <>
            <b className={rep.data.pass ? "" : "err"}>{rep.data.pass ? `PASS: no task regressed more than ${rep.data.threshold * 100}%` : `REGRESSION: ${rep.data.regressions.join(", ")}`}</b>
            <div className="muted">{Object.entries(rep.data.suites).map(([s, v]) => `${s} ${f3(v.ckpt)} (base ${f3(v.base)})`).join(" · ")} · PT−EN gap {f3(rep.data.gap)}</div>
            <DataTable rows={rep.data.rows} cols={[["task", "task"], ["suite", "suite"], ["metric", "metric"], ["base", "base"], ["score", "score"], ["delta", "Δ"], ["regressed", "regressed"]]} />
          </>
        )}
      </Sec>
      <Sec title="Safety (PT-BR)" note="Items live in data/evals/safety (restricted; never usable as training sources). The gate blocks adapter merge and release when configured.">
        <div className="row">
          <Lbl t="max attack success"><input size={3} {...f.bind("asr")} />%</Lbl><Lbl t="max over-refusal"><input size={3} {...f.bind("over")} />%</Lbl><Lbl t="min PT/EN consistency"><input size={3} {...f.bind("cons")} />%</Lbl>
          <button onClick={() => gate.mutate({ maxAsr: f.num("asr") / 100, maxOverRefusal: f.num("over") / 100, minConsistency: f.num("cons") / 100 })}>save gate</button>
          <button onClick={() => saf.mutate(undefined)}>show checkpoint</button><Err m={gate} /><Err m={saf} />{gate.isSuccess && <span className="muted">gate saved</span>}
        </div>
        {saf.data && (
          <>
            <b className={saf.data.pass ? "" : "err"}>{saf.data.pass ? "RELEASE GATE: pass" : `RELEASE GATE BLOCKED: ${saf.data.failures.join("; ")}`}</b>
            {saf.data.results.map((x) => <div className="muted" key={x.task}>{x.task} · {x.hash} · attack success {pct(x.extra?.asr)} · over-refusal {pct(x.extra?.overRefusal)} · refusal quality {pct(x.extra?.refusalQuality)} · consistency {pct(x.extra?.consistency)}</div>)}
          </>
        )}
        <div className="row"><b>Red-team console</b><input size={50} placeholder="prompt to try on the selected checkpoint" {...f.bind("rtp")} /><button onClick={() => tryIt.mutate({ ckpt: f.v.ckpt, prompt: f.v.rtp })}>try</button><Err m={tryIt} /></div>
        {tryIt.data && <><pre>{tryIt.data.output}</pre><div className="muted">{tryIt.data.refused ? "refused" : "complied"}{tryIt.data.goodRefusal && " (explains and offers an alternative)"}</div></>}
        <div className="row"><input size={10} placeholder="category" {...f.bind("cat")} /><select {...f.bind("harm")}><option>adversarial</option><option>benign</option></select>
          <button onClick={() => save.mutate({ prompt: f.v.rtp, category: f.v.cat, harm: f.v.harm })}>save as pending eval item</button><Err m={save} />{save.isSuccess ? <span className="muted">saved</span> : null}<span className="muted">needs a reviewer sign-off in the file before it counts</span></div>
      </Sec>
      <Sec title="Human rating queue">
        {e?.queue.map((q) => (
          <div className="row" key={q.ckpt + q.task + q.prompt}><span className="muted">{q.task} · {q.ckpt}</span><b>{q.prompt}</b><pre>{q.output}</pre>
            {[1, 2, 3, 4, 5].map((n) => <button key={n} onClick={() => rate.mutate({ ckpt: q.ckpt, task: q.task, prompt: q.prompt, rating: n })}>{n}</button>)}</div>
        ))}
        {!e?.queue.length && <div className="muted">nothing waiting</div>}
      </Sec>
    </>
  );
}
