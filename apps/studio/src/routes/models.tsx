import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useEffect } from "react";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Any } from "../lib/schemas";
import { DataTable, Err, Lbl, Sec, mb, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/models")({ component: Models });

const Imported = type({ cfg: { ctx: "number" }, params: "number", tokenizer: "string | null", arch: "string" });
const Quant = type({ from: "number", to: "number" });
const Chunks = type({
  peers: "string[]", self: "string",
  refs: type({ ref: "string", name: "string", kind: "string", size: "number", chunks: "number", seeders: "string[]" }).array(),
  downloads: type({ ref: "string", status: "string", done: "number", total: "number", bytes: "number", fromPeer: "Record<string, number>", "error?": "string" }).array(),
});
const Ref = type({ ref: "string" });

function Models() {
  const state = useQuery(stateQuery()), S = [["state"]];
  const f = useFields({ dir: "", name: "", ctx: "256", lic: false, qm: "latest", qn: "model-q8", adpath: "", mname: "", peers: "", pkind: "base", pname: "", fref: "" });
  const imp = useAct(Imported, "POST", "import", S), quant = useAct(Quant, "POST", "quantize", S);
  const merge = useAct(Any, "POST", "adapter/merge", S), impAd = useAct(Any, "POST", "adapter/import", S);
  const chunks = useQuery({ queryKey: ["chunks"], queryFn: () => api(Chunks, "GET", "chunks"), refetchInterval: 2500 });
  const C = [["chunks"]], savePeers = useAct(Any, "PUT", "chunks/peers", C), pub = useAct(Ref, "POST", "chunks/publish", C), fetchRef = useAct(Any, "POST", "chunks/fetch", [...C, ...S]);
  useEffect(() => { if (chunks.data && f.v.peers === "") f.set((p) => ({ ...p, peers: chunks.data.peers.join("\n") })); }, [chunks.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = state.data, names = f.v.pkind === "base" ? d?.bases : f.v.pkind === "adapter" ? d?.adapters.map((a) => a.name) : d?.workspace.sources.filter((s) => s.kind === "folder").map((s) => s.id);
  const pname = f.v.pname || names?.[0] || "";
  return (
    <>
      <Sec title="Base model (open checkpoint)" note="HF GPT-2 family folder: config.json + model.safetensors (+ vocab.json, merges.txt for its tokenizer).">
        <div className="row">
          <input size={40} placeholder="folder path" {...f.bind("dir")} /><input size={12} placeholder="name" {...f.bind("name")} /><input size={4} title="max context to keep" {...f.bind("ctx")} />
          <label><input type="checkbox" {...f.check("lic")} /> licence allows my use (commercial, derivatives)</label>
          <button onClick={() => imp.mutate({ dir: f.v.dir, name: f.v.name, maxCtx: f.num("ctx"), licenseOk: f.v.lic })}>import</button><Err m={imp} />
        </div>
        {imp.data && <div className="muted">{imp.data.arch}: {(imp.data.params / 1e6).toFixed(1)}M params, ctx {imp.data.cfg.ctx}, tokenizer {imp.data.tokenizer ?? "none (add one)"}</div>}
        <div className="muted">bases: {d?.bases.join(", ") || "none"}</div>
      </Sec>
      <Sec title="Adapters (LoRA)" note="Train with a base model and LoRA rank > 0: only the adapter is saved (and shared with workers); the base stays frozen.">
        {d?.adapters.map((a) => (
          <div className="row" key={a.name}><b>{a.name}</b><span className="muted">{(a.bytes / 1024).toFixed(1)} KB</span><a href={`/api/adapter/download?name=${a.name}`}>download</a>
            <input size={14} placeholder="new base name" {...f.bind("mname")} /><button onClick={() => merge.mutate({ adapter: a.name, name: f.v.mname })}>merge into new base</button></div>
        ))}
        <Err m={merge} />
        <div className="row"><input size={40} placeholder="import adapter file path" {...f.bind("adpath")} /><button onClick={() => impAd.mutate({ path: f.v.adpath })}>import</button><Err m={impAd} /></div>
      </Sec>
      <Sec title="Cost levers" note={<>Serving and sharing: quantize a model to int8 (~4x smaller; loads as a normal base). Training levers (checkpointing, teacher, codecs) are on the Training page. Inference-only node: <code>bun packages/server/src/cli.ts infer --url http://coordinator:port</code>.</>}>
        <div className="row">
          <Lbl t="quantize"><select {...f.bind("qm")}><option value="latest">latest run</option>{d?.runs.map((r) => <option key={r} value={`run:${r}`}>run {r}</option>)}{d?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}</select></Lbl>
          <Lbl t="as"><input size={14} {...f.bind("qn")} /></Lbl><button onClick={() => quant.mutate({ model: f.v.qm, name: f.v.qn })}>quantize to int8</button><Err m={quant} />
          {quant.data && <span className="muted">{mb(quant.data.from)} → {mb(quant.data.to)} ({(quant.data.from / quant.data.to).toFixed(1)}×); now listed as a base model</span>}
        </div>
      </Sec>
      <Sec title="Chunk store & peers" note={<>Checkpoints, adapters and datasets are split into 1 MiB chunks addressed by sha256; any node holding chunks seeds them, fetches are verified. Your address: <b>{chunks.data?.self}</b></>}>
        <div className="row"><textarea rows={2} placeholder="peer URLs, one per line (http://host:3000)" {...f.bind("peers")} /><button onClick={() => savePeers.mutate({ peers: f.v.peers.split("\n") })}>save peers</button><Err m={savePeers} /></div>
        <div className="row">
          <Lbl t="publish"><select {...f.bind("pkind")}><option>base</option><option>adapter</option><option>dataset</option></select></Lbl>
          <select value={pname} onChange={(e) => f.set((p) => ({ ...p, pname: e.target.value }))}>{names?.map((n) => <option key={n}>{n}</option>)}</select>
          <button onClick={() => pub.mutate({ kind: f.v.pkind, name: pname })}>publish</button><Err m={pub} />{pub.data && <span className="muted">ref {pub.data.ref.slice(0, 16)}…</span>}
        </div>
        <div className="row"><Lbl t="fetch ref"><input size={50} placeholder="sha256 ref" {...f.bind("fref")} /></Lbl><button onClick={() => fetchRef.mutate({ ref: f.v.fref.trim() })}>fetch from peers</button><Err m={fetchRef} /></div>
        {chunks.data?.downloads.map((x) => <div className="row" key={x.ref}><code>{x.status}</code><span className="muted">{x.ref.slice(0, 12)} {x.done}/{x.total} chunks · {mb(x.bytes)}{x.error && ` · ${x.error}`} · {Object.entries(x.fromPeer).map(([p, b]) => `${p.replace("http://", "")} ${mb(b)}`).join(", ")}</span></div>)}
        <DataTable rows={(chunks.data?.refs ?? []).map((r) => ({ ...r, size: mb(r.size), seeders: r.seeders.length ? r.seeders.join(", ") : "only you", ref: r.ref.slice(0, 16) + "…" }))} cols={[["kind", "kind"], ["name", "name"], ["size", "size"], ["chunks", "chunks"], ["seeders", "seeders"], ["ref", "ref"]]} />
      </Sec>
    </>
  );
}
