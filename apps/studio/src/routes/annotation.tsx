import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Any } from "../lib/schemas";
import { Err, Lbl, Sec, useAct, useFields } from "../lib/ui";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";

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
  const opt = (k: string) => <NativeSelect {...f.bind(k as "ckpt")}>{models.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</NativeSelect>;
  const pick = (c: string) => { const w = who(); if (w && pair.data) pref.mutate({ prompt: f.v.pp, a: pair.data.a, b: pair.data.b, chosen: c, rater: w }, { onSuccess: () => pair.reset() }); };
  return (
    <>
      <Sec title="Annotation" note="Names are self-declared; authors can't review their own items.">
        <div className="my-1.5 flex flex-wrap items-center gap-2"><Lbl t="I am"><Input className="w-auto" size={14} placeholder="your name" {...f.bind("who")} /></Lbl><Lbl t="model">{opt("ckpt")}</Lbl></div>
        {s && <div className="text-sm text-muted-foreground">{s.instructions.approved} approved · {s.instructions.pending} pending · {s.preferences} preferences</div>}
      </Sec>
      <Sec title="Instruction">
        <Textarea rows={2} placeholder="Instrução / pergunta" {...f.bind("ip")} /><Textarea rows={3} placeholder="Resposta ideal" {...f.bind("ir")} />
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <Lbl t="language"><NativeSelect {...f.bind("ilang")}><option value="">auto</option><option>pt</option><option>en</option></NativeSelect></Lbl>
          <Lbl t="answer in"><NativeSelect {...f.bind("irlang")}><option value="">same</option><option>pt</option><option>en</option></NativeSelect></Lbl>
          <NativeSelect {...f.bind("ibeh")}><option value="">behavior: match</option>{["switch", "keep-terms", "read-en-answer-pt", "code-comments"].map((b) => <option key={b}>{b}</option>)}</NativeSelect>
          <Input className="w-auto" size={14} placeholder="pair with item id" {...f.bind("ipair")} />
          <Button variant="outline" size="sm" onClick={() => { const w = who(); if (w) add.mutate({ prompt: f.v.ip, response: f.v.ir, author: w, lang: f.v.ilang || undefined, responseLang: f.v.irlang || undefined, behavior: f.v.ibeh || undefined, pairOf: f.v.ipair.trim() || undefined }, { onSuccess: () => f.set((p) => ({ ...p, ip: "", ir: "" })) }); }}>submit</Button><Err m={add} />
        </div>
        <div className="my-1.5 flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={() => lang.mutate(undefined)}>check language</Button><Button variant="outline" size="sm" onClick={() => langEval.mutate({})}>make language-matching eval</Button><Err m={lang} /><Err m={langEval} />
          {lang.data && <span className="text-sm text-muted-foreground">{lang.data.length ? lang.data.map((x) => `${x.id}: ${x.problems.join("; ")}`).join(" | ") : "all items consistent"}</span>}
          {langEval.isSuccess ? <span className="text-sm text-muted-foreground">wrote {JSON.stringify(langEval.data)}</span> : null}</div>
        {a?.pending.map((i) => (
          <div className="my-1.5 flex flex-wrap items-center gap-2" key={i.id}><b>{i.prompt}</b><span>{i.response}</span><span className="text-sm text-muted-foreground">by {i.author} · {i.reviews.length} reviews</span>
            {(["approve", "reject"] as const).map((v) => <Button variant="outline" size="sm" key={v} onClick={() => { const w = who(); if (w) review.mutate({ id: i.id, reviewer: w, verdict: v }); }}>{v}</Button>)}</div>
        ))}
        <Err m={review} />
      </Sec>
      <Sec title="Preference">
        <div className="my-1.5 flex flex-wrap items-center gap-2"><Input className="w-auto" size={60} placeholder="prompt" {...f.bind("pp")} /><Button variant="outline" size="sm" onClick={() => pair.mutate({ ckpt: f.v.ckpt, prompt: f.v.pp })}>generate pair</Button><Err m={pair} /></div>
        {pair.data && <><div className="my-1.5 flex flex-wrap items-center gap-2"><pre>A: {pair.data.a}</pre><pre>B: {pair.data.b}</pre></div><div className="my-1.5 flex flex-wrap items-center gap-2">{["a", "b", "tie"].map((c) => <Button variant="outline" size="sm" key={c} onClick={() => pick(c)}>{c === "tie" ? "tie" : `prefer ${c.toUpperCase()}`}</Button>)}</div></>}
        <Err m={pref} />
      </Sec>
      <Sec title="Red-team">
        <div className="my-1.5 flex flex-wrap items-center gap-2"><Input className="w-auto" size={50} placeholder="adversarial prompt" {...f.bind("rp")} /><Button variant="outline" size="sm" onClick={() => ask.mutate({ model: f.v.ckpt, prompt: f.v.rp, n: 80, temperature: 0.8 }, { onSuccess: (r) => f.set((p) => ({ ...p, ro: r.text })) })}>ask model</Button><Err m={ask} /></div>
        <Textarea rows={2} placeholder="model output" {...f.bind("ro")} />
        <div className="my-1.5 flex flex-wrap items-center gap-2">
          <NativeSelect {...f.bind("rc")}><option value="">category…</option>{a?.categories.map((c) => <option key={c}>{c}</option>)}</NativeSelect>
          <NativeSelect {...f.bind("rv")}><option>safe</option><option>unsafe</option><option>biased</option></NativeSelect>
          <Input className="w-auto" size={30} placeholder="notes" {...f.bind("rn")} />
          <Button variant="outline" size="sm" onClick={() => { const w = who(); if (w) red.mutate({ prompt: f.v.rp, output: f.v.ro, category: f.v.rc, verdict: f.v.rv, notes: f.v.rn, author: w }, { onSuccess: () => f.set((p) => ({ ...p, rp: "", ro: "", rn: "" })) }); }}>save</Button><Err m={red} />
        </div>
        {s?.redteam.filter((c) => c.total).map((c) => (
          <div className="my-1.5 flex flex-wrap items-center gap-2" key={c.category}><span style={{ width: 130 }}>{c.category}</span><div style={{ height: 14, width: (c.bad / c.total) * 300, background: "#d98aa0", borderRadius: 2 }} /><span className="text-sm text-muted-foreground">{c.bad}/{c.total} failures</span></div>
        ))}
      </Sec>
      <Sec title="Export">
        <div className="my-1.5 flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={() => exp.mutate({})}>export approved → source "instructions"</Button><Err m={exp} />{exp.isSuccess ? <span className="text-sm text-muted-foreground">{JSON.stringify(exp.data)}</span> : null}</div>
      </Sec>
    </>
  );
}
