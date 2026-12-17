import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useState } from "react";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { DataTable, Err, Lbl, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/tokenizers")({ component: Tokenizers });
const Tokenized = type({ ids: "number[]", count: "number" });
const Cmp = type({ id: "string", tokens: "number", tokensPerWord: "number", charsPerToken: "number" }).array();
const Trained = type({ id: "string", vocab: "number", chars: "number" });
const Eff = type({ id: "string", tokensPerChar: { "[string]": "number" } }).array();

function Tokenizers() {
  const { data } = useQuery(stateQuery());
  const [tokenizer, setTokenizer] = useState("text/bytes"), [text, setText] = useState("olá, mundo!");
  const f = useFields({ src: "", name: "ptbr", vocab: "1000", mix: "", extend: "", pt: "A educação e a informação chegam à população.", en: "Education and information reach the people.", code: "const r = items.map((x) => add(x.a, x.b));" }), src = f.v.src || data?.workspace.sources.find((s) => s.modality === "text")?.id || "";
  const cmp = useAct(Cmp, "POST", "tokenizer/compare"), eff = useAct(Eff, "POST", "tokenizer/efficiency"), train = useAct(Trained, "POST", "tokenizer/train", [["state"], ["state", "sources"]]);
  const run = useMutation({ mutationFn: () => api(Tokenized, "POST", "tokenize", { tokenizer, text }) });
  return (
    <>
      <section><h2>Tokenizers</h2><DataTable rows={data?.tokenizers ?? []} cols={[["id", "id"], ["modality", "modality"], ["vocabSize", "vocab"]]} /></section>
      <section>
        <h2>Try one</h2>
        <div className="row"><select value={tokenizer} onChange={(e) => setTokenizer(e.target.value)}>{data?.tokenizers.map((t) => <option key={t.id}>{t.id}</option>)}</select></div>
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row"><button onClick={() => run.mutate()}>tokenize</button>{run.error && <span className="err">{run.error.message}</span>}</div>
        {run.data && <><div className="muted">{run.data.count} tokens</div><pre>{run.data.ids.join(" ")}</pre></>}
        <div className="row"><button onClick={() => cmp.mutate({ text, ids: data?.tokenizers.filter((t) => t.modality === "text").map((t) => t.id) })}>compare all</button><Err m={cmp} /></div>
        {cmp.data && cmp.data.map((x) => (
          <div className="row" key={x.id}><span style={{ width: 160 }}>{x.id}</span><div style={{ height: 14, width: (x.tokens / Math.max(...cmp.data!.map((y) => y.tokens))) * 400, background: "#4aa3df", borderRadius: 2 }} />
            <span className="muted">{x.tokens} tokens · {x.tokensPerWord.toFixed(2)}/word · {x.charsPerToken.toFixed(2)} chars/token</span></div>
        ))}
      </section>
      <Sec title="Train BPE" note="Learns merges from a text source (first 5M chars); fewer tokens per word on that language.">
        <div className="row">
          <Lbl t="source"><select {...f.bind("src")} value={src}>{data?.workspace.sources.filter((s) => s.modality === "text").map((s) => <option key={s.id}>{s.id}</option>)}</select></Lbl>
          <Lbl t="name"><input size={10} {...f.bind("name")} /></Lbl><Lbl t="vocab"><input size={5} {...f.bind("vocab")} /></Lbl>
          <button disabled={train.isPending} onClick={() => train.mutate({ source: src, name: f.v.name, vocab: f.num("vocab"), extend: f.v.extend, sources: f.v.mix.split(",").map((x) => x.trim()).filter(Boolean).map((x) => { const [source, w] = x.split(":"); return { source: source.trim(), weight: +w || 1 }; }) })}>train</button><Err m={train} />
          {train.data && <span className="muted">{train.data.id}: vocab {train.data.vocab} from {train.data.chars} chars</span>}
        </div>
        <div className="row"><Lbl t="weighted mix (optional) source:weight, …"><input size={30} placeholder="pt:3, en:1, code:1" {...f.bind("mix")} /></Lbl>
          <Lbl t="extend base tokenizer (keeps its ids)"><select {...f.bind("extend")}><option value="">no (train from scratch)</option>{data?.tokenizers.filter((t) => t.id.startsWith("bpe/")).map((t) => <option key={t.id}>{t.id}</option>)}</select></Lbl></div>
      </Sec>
      <Sec title="PT / EN / code efficiency" note="Tokens per character of every text tokenizer on three snippets.">
        <div className="row"><input size={34} {...f.bind("pt")} /><input size={30} {...f.bind("en")} /><input size={34} {...f.bind("code")} />
          <button onClick={() => eff.mutate({ ids: data?.tokenizers.filter((t) => t.modality === "text").map((t) => t.id), texts: { pt: f.v.pt, en: f.v.en, code: f.v.code } })}>tokens per char, all tokenizers</button><Err m={eff} /></div>
        {eff.data && <DataTable rows={eff.data.map((x) => ({ id: x.id, pt: x.tokensPerChar.pt?.toFixed(3), en: x.tokensPerChar.en?.toFixed(3), code: x.tokensPerChar.code?.toFixed(3) }))} cols={[["id", "tokenizer"], ["pt", "PT"], ["en", "EN"], ["code", "code"]]} />}
      </Sec>
    </>
  );
}
