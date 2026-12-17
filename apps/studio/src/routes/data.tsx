import { useLiveQuery } from "@tanstack/react-db";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { mixtures, sources, stateQuery } from "../lib/db";
import type { Mixture, Source } from "../lib/schemas";
import { DataTable, Err, Lbl, Sec, palette, pct, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/data")({ component: Data });

const Describe = type({ samples: "number", tokens: "number", distinct: "number", vocab: "number", preview: "string", top: type({ id: "number", n: "number" }).array() });
const Parallel = type({ total: "number", kept: "number", reasons: "Record<string, number>", dropped: type({ id: "string", reason: "string" }).array() });
const Ratios = type({ targets: "Record<string, number> | null", realized: "Record<string, number>" });
const LANGS = ["pt", "en", "code", "parallel", "other"];

function Data() {
  const { data: src } = useLiveQuery({ query: (q) => q.from({ s: sources }) });
  const { data: mixes } = useLiveQuery({ query: (q) => q.from({ m: mixtures }) });
  const { data: state } = useQuery(stateQuery());
  const toks = state?.tokenizers ?? [];
  const f = useFields({ id: "", kind: "folder", val: "", lic: "", org: "", mid: "", tok: "text/bytes" });
  const add = () => {
    const { id, kind, val } = f.v, base = { id: id.trim(), modality: "text", license: f.v.lic.trim() || undefined, origin: f.v.org.trim() || undefined };
    if (!base.id || !val) return;
    sources.insert((kind === "inline" ? { ...base, kind, text: val } : { ...base, kind, path: val }) as never);
    f.set((p) => ({ ...p, id: "", val: "" }));
  };
  return (
    <>
      <Sec title="Sources" note="Text files, folders or translated sentence pairs you teach the model from.">
        {src.map((s) => <SourceRow key={s.id} s={s} toks={toks.filter((t) => t.modality === s.modality).map((t) => t.id)} />)}
        <div className="row">
          <input size={10} placeholder="id" {...f.bind("id")} />
          <select {...f.bind("kind")}><option>folder</option><option>inline</option><option>parallel</option></select>
          <input size={30} placeholder="folder path, or text" {...f.bind("val")} /><input size={18} placeholder="licence (e.g. CC-BY-4.0)" {...f.bind("lic")} /><input size={14} placeholder="origin (e.g. gov.br)" {...f.bind("org")} />
          <button onClick={add}>add</button>
        </div>
      </Sec>
      <Sec title="Mixtures">
        {mixes.map((m) => <MixRow key={m.id} m={m} toks={toks} />)}
        <div className="row"><input placeholder="new mixture id" size={16} {...f.bind("mid")} /><button disabled={!f.v.mid} onClick={() => { mixtures.insert({ id: f.v.mid.trim(), entries: [] }); f.set((p) => ({ ...p, mid: "" })); }}>create</button></div>
      </Sec>
    </>
  );
}

function SourceRow({ s, toks }: { s: Source; toks: string[] }) {
  const f = useFields({ tok: toks[0] ?? "text/bytes" });
  const desc = useAct(Describe, "GET", () => `describe?source=${s.id}&tokenizer=${f.v.tok}`), par = useAct(Parallel, "GET", () => `parallel?source=${s.id}`);
  const top = desc.data?.top[0]?.n || 1;
  return (
    <div>
      <div className="row">
        <b>{s.id}</b><span className="muted">{s.modality} {s.kind}: {s.path ?? s.text?.slice(0, 40)}</span>
        <code style={s.license ? undefined : { color: "#e6b35a" }}>{s.license || "no licence"}</code>
        <select {...f.bind("tok")}>{toks.map((t) => <option key={t}>{t}</option>)}</select>
        <button onClick={() => desc.mutate(undefined)}>inspect</button>
        {s.kind === "parallel" && <button onClick={() => par.mutate(undefined)}>alignment report</button>}
        <label title="drop repeated paragraphs"><input type="checkbox" checked={!!s.dedup} onChange={(e) => sources.update(s.id, (d) => { d.dedup = e.target.checked; })} /> dedup</label>
        <button onClick={() => sources.delete(s.id)}>✕</button><Err m={desc} /><Err m={par} />
      </div>
      {desc.data && (
        <>
          <div className="muted">{desc.data.samples} samples · {desc.data.tokens} tokens · {desc.data.distinct}/{desc.data.vocab} distinct</div>
          <pre>{desc.data.preview}</pre>
          {desc.data.top.slice(0, 12).map((t) => <div className="row" key={t.id}><code>{t.id}</code><div style={{ height: 14, width: (t.n / top) * 400, background: palette[0], borderRadius: 2 }} /><span className="muted">{t.n}</span></div>)}
        </>
      )}
      {par.data && <><div className="muted">{par.data.kept} of {par.data.total} pairs kept · dropped: {Object.entries(par.data.reasons).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}</div><pre>{par.data.dropped.map((d) => `${d.id}: ${d.reason}`).join("\n")}</pre></>}
    </div>
  );
}

function MixRow({ m, toks }: { m: Mixture; toks: { id: string; modality: string }[] }) {
  const { data: state } = useQuery(stateQuery());
  const f = useFields({ add: "", preset: "" });
  const ratios = useAct(Ratios, "GET", () => `ratios?mixture=${m.id}`);
  const total = m.entries.reduce((n, e) => n + e.weight, 0) || 1, srcs = state?.workspace.sources ?? [];
  const edit = (fn: (d: typeof m) => void) => mixtures.update(m.id, fn as never);
  const langs = [...new Set([...Object.keys(m.targets ?? {}), ...Object.keys(ratios.data?.realized ?? {})])];
  return (
    <div style={{ marginBottom: 14 }}>
      <b>{m.id}</b> <button onClick={() => mixtures.delete(m.id)}>✕</button>
      <div className="stack">{m.entries.map((e, i) => <div key={e.source} style={{ width: `${(e.weight / total) * 100}%`, background: palette[i % 5] }}>{e.source} {((e.weight / total) * 100).toFixed(0)}%</div>)}</div>
      {m.entries.map((e, i) => {
        const mod = srcs.find((s) => s.id === e.source)?.modality;
        return (
          <div className="row" key={e.source}>
            <span style={{ width: 110 }}>{e.source}</span>
            <input type="range" min={0} max={10} step={0.5} value={e.weight} onChange={(ev) => edit((d) => { d.entries[i]!.weight = +ev.target.value; })} /><span>{e.weight}</span>
            <span className="muted">→</span>
            <input type="range" min={0} max={10} step={0.5} title="curriculum: weight at the end of training" value={e.weightEnd ?? e.weight} onChange={(ev) => edit((d) => { d.entries[i]!.weightEnd = +ev.target.value; })} />
            <select title="language tag (auto = detect)" value={e.lang ?? ""} onChange={(ev) => edit((d) => { d.entries[i]!.lang = ev.target.value || undefined; })}><option value="">lang: auto</option>{LANGS.map((l) => <option key={l}>{l}</option>)}</select>
            <select value={e.tokenizer} onChange={(ev) => edit((d) => { d.entries[i]!.tokenizer = ev.target.value; })}>{toks.filter((t) => t.modality === mod).map((t) => <option key={t.id}>{t.id}</option>)}</select>
            <button onClick={() => edit((d) => { d.entries.splice(i, 1); })}>✕</button>
          </div>
        );
      })}
      <div className="row">
        <select {...f.bind("add")}><option value="">+ source…</option>{srcs.filter((s) => !m.entries.some((e) => e.source === s.id)).map((s) => <option key={s.id}>{s.id}</option>)}</select>
        <button disabled={!f.v.add} onClick={() => { const s = srcs.find((x) => x.id === f.v.add)!; edit((d) => { d.entries.push({ source: s.id, weight: 1, tokenizer: toks.find((t) => t.modality === s.modality)?.id ?? "text/bytes" }); }); f.set((p) => ({ ...p, add: "" })); }}>add</button>
      </div>
      <div className="row">
        <span className="muted">language targets</span>
        {["pt", "en", "code", "parallel"].map((l) => (
          <label key={l}>{l} <input size={4} placeholder={l} defaultValue={m.targets?.[l] ?? ""} onBlur={(e) => { const v = parseFloat(e.target.value); edit((d) => { const t = { ...(d.targets ?? {}) }; if (isNaN(v)) delete t[l]; else t[l] = v; d.targets = Object.keys(t).length ? t : undefined; }); }} /></label>
        ))}
        <select {...f.bind("preset")} onChange={(e) => { if (e.target.value) edit((d) => { d.targets = { ...state!.presets[e.target.value]! }; }); }}><option value="">preset…</option>{Object.keys(state?.presets ?? {}).map((k) => <option key={k}>{k}</option>)}</select>
        <button onClick={() => ratios.mutate(undefined)}>measure realized</button><Err m={ratios} />
      </div>
      {ratios.data && <DataTable rows={langs.map((l) => ({ language: l, target: pct(ratios.data!.targets?.[l]), realized: pct(ratios.data!.realized[l]) }))} cols={[["language", "language"], ["target", "target"], ["realized", "realized"]]} />}
    </div>
  );
}
