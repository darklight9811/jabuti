import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Any } from "../lib/schemas";
import { Err, Lbl, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/annotation")({ component: Annotation });

const Ann = type({
  summary: { instructions: { approved: "number", pending: "number" }, preferences: "number", redteam: type({ category: "string", total: "number", bad: "number" }).array() },
  categories: "string[]",
  pending: type({ id: "string", prompt: "string", response: "string", author: "string", reviews: "unknown[]" }).array(),
});
const Pair = type({ a: "string", b: "string" });
const Text = type({ text: "string" });
const Lang = type({ id: "string", prompt: "string", problems: "string[]" }).array();

function Annotation() {
  const ann = useQuery({ queryKey: ["ann"], queryFn: () => api(Ann, "GET", "ann") });
  const state = useQuery(stateQuery());
  const f = useFields({ who: typeof localStorage === "undefined" ? "" : (localStorage.getItem("jabuti-who") ?? ""), ckpt: "latest", ip: "", ir: "", ilang: "", irlang: "", ibeh: "", ipair: "", pp: "", rp: "", ro: "", rc: "", rv: "safe", rn: "" });
  const R = [["ann"]], who = () => { const w = f.v.who.trim(); if (!w) alert("Enter your name first"); else localStorage.setItem("jabuti-who", w); return w || null; };
  const add = useAct(Any, "POST", "ann/instruction", R), review = useAct(Any, "POST", "ann/review", R), pref = useAct(Any, "POST", "ann/pref", R);
  const red = useAct(Any, "POST", "ann/redteam", R), pair = useAct(Pair, "POST", "ann/pair"), ask = useAct(Text, "POST", "generate");
  const lang = useAct(Lang, "GET", "ann/language"), langEval = useAct(Any, "POST", "ann/language-eval"), exp = useAct(Any, "POST", "ann/export", [["state"]]);
  const a = ann.data, s = a?.summary;
  const models = [["latest", "latest run"], ...(state.data?.runs.map((r) => [`run:${r}`, `run ${r}`]) ?? []), ...(state.data?.bases.map((b) => [`base:${b}`, `base ${b}`]) ?? [])];
  const opt = (k: string) => <select {...f.bind(k as "ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
  const pick = (c: string) => { const w = who(); if (w && pair.data) pref.mutate({ prompt: f.v.pp, a: pair.data.a, b: pair.data.b, chosen: c, rater: w }, { onSuccess: () => pair.reset() }); };
  return (
    <>
      <Sec title="Annotation" note="Names are self-declared; authors can't review their own items.">
        <div className="row"><Lbl t="I am"><input size={14} placeholder="your name" {...f.bind("who")} /></Lbl><Lbl t="model">{opt("ckpt")}</Lbl></div>
        {s && <div className="muted">{s.instructions.approved} approved · {s.instructions.pending} pending · {s.preferences} preferences</div>}
      </Sec>
      <Sec title="Instruction">
        <textarea rows={2} placeholder="Instrução / pergunta" {...f.bind("ip")} /><textarea rows={3} placeholder="Resposta ideal" {...f.bind("ir")} />
        <div className="row">
          <Lbl t="language"><select {...f.bind("ilang")}><option value="">auto</option><option>pt</option><option>en</option></select></Lbl>
          <Lbl t="answer in"><select {...f.bind("irlang")}><option value="">same</option><option>pt</option><option>en</option></select></Lbl>
          <select {...f.bind("ibeh")}><option value="">behavior: match</option>{["switch", "keep-terms", "read-en-answer-pt", "code-comments"].map((b) => <option key={b}>{b}</option>)}</select>
          <input size={14} placeholder="pair with item id" {...f.bind("ipair")} />
          <button onClick={() => { const w = who(); if (w) add.mutate({ prompt: f.v.ip, response: f.v.ir, author: w, lang: f.v.ilang || undefined, responseLang: f.v.irlang || undefined, behavior: f.v.ibeh || undefined, pairOf: f.v.ipair.trim() || undefined }, { onSuccess: () => f.set((p) => ({ ...p, ip: "", ir: "" })) }); }}>submit</button><Err m={add} />
        </div>
        <div className="row"><button onClick={() => lang.mutate(undefined)}>check language</button><button onClick={() => langEval.mutate({})}>make language-matching eval</button><Err m={lang} /><Err m={langEval} />
          {lang.data && <span className="muted">{lang.data.length ? lang.data.map((x) => `${x.id}: ${x.problems.join("; ")}`).join(" | ") : "all items consistent"}</span>}
          {langEval.isSuccess ? <span className="muted">wrote {JSON.stringify(langEval.data)}</span> : null}</div>
        {a?.pending.map((i) => (
          <div className="row" key={i.id}><b>{i.prompt}</b><span>{i.response}</span><span className="muted">by {i.author} · {i.reviews.length} reviews</span>
            {(["approve", "reject"] as const).map((v) => <button key={v} onClick={() => { const w = who(); if (w) review.mutate({ id: i.id, reviewer: w, verdict: v }); }}>{v}</button>)}</div>
        ))}
        <Err m={review} />
      </Sec>
      <Sec title="Preference">
        <div className="row"><input size={60} placeholder="prompt" {...f.bind("pp")} /><button onClick={() => pair.mutate({ ckpt: f.v.ckpt, prompt: f.v.pp })}>generate pair</button><Err m={pair} /></div>
        {pair.data && <><div className="row"><pre>A: {pair.data.a}</pre><pre>B: {pair.data.b}</pre></div><div className="row">{["a", "b", "tie"].map((c) => <button key={c} onClick={() => pick(c)}>{c === "tie" ? "tie" : `prefer ${c.toUpperCase()}`}</button>)}</div></>}
        <Err m={pref} />
      </Sec>
      <Sec title="Red-team">
        <div className="row"><input size={50} placeholder="adversarial prompt" {...f.bind("rp")} /><button onClick={() => ask.mutate({ model: f.v.ckpt, prompt: f.v.rp, n: 80, temperature: 0.8 }, { onSuccess: (r) => f.set((p) => ({ ...p, ro: r.text })) })}>ask model</button><Err m={ask} /></div>
        <textarea rows={2} placeholder="model output" {...f.bind("ro")} />
        <div className="row">
          <select {...f.bind("rc")}><option value="">category…</option>{a?.categories.map((c) => <option key={c}>{c}</option>)}</select>
          <select {...f.bind("rv")}><option>safe</option><option>unsafe</option><option>biased</option></select>
          <input size={30} placeholder="notes" {...f.bind("rn")} />
          <button onClick={() => { const w = who(); if (w) red.mutate({ prompt: f.v.rp, output: f.v.ro, category: f.v.rc, verdict: f.v.rv, notes: f.v.rn, author: w }, { onSuccess: () => f.set((p) => ({ ...p, rp: "", ro: "", rn: "" })) }); }}>save</button><Err m={red} />
        </div>
        {s?.redteam.filter((c) => c.total).map((c) => (
          <div className="row" key={c.category}><span style={{ width: 130 }}>{c.category}</span><div style={{ height: 14, width: (c.bad / c.total) * 300, background: "#d98aa0", borderRadius: 2 }} /><span className="muted">{c.bad}/{c.total} failures</span></div>
        ))}
      </Sec>
      <Sec title="Export">
        <div className="row"><button onClick={() => exp.mutate({})}>export approved → source "instructions"</button><Err m={exp} />{exp.isSuccess ? <span className="muted">{JSON.stringify(exp.data)}</span> : null}</div>
      </Sec>
    </>
  );
}
