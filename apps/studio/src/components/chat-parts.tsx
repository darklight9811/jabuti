import { Link } from "@tanstack/react-router";
import { type } from "arktype";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../lib/api";
import type { Att, Ctx } from "../lib/chat-db";
import type { Settings } from "../lib/chat-logic";
import { loadBase } from "../lib/chat-logic";
import { McpResult, type McpTools } from "../lib/mcp";
import type { State } from "../lib/schemas";

export const Out = type({ text: "string", "promptTokens?": "number", "ctx?": "number" });
export const Hits = type({ hits: type({ source: "string", file: "string", text: "string", score: "number" }).array() });

export function Attachment({ a }: { a: Att }) {
  const [url, setUrl] = useState("");
  useEffect(() => { const u = URL.createObjectURL(a.blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [a.blob]);
  if (!url) return null;
  return a.kind === "image" ? <img src={url} alt={a.name} className="max-h-56 rounded-xl border" /> : <audio controls src={url} className="h-9 max-w-full" />;
}

/** A small on/off switch in the composer. */
export const Chip = ({ on, onClick, icon, children, disabled, title }: { on: boolean; onClick: () => void; icon: ReactNode; children: ReactNode; disabled?: boolean; title?: string }) => (
  <button type="button" aria-pressed={on} disabled={disabled} title={title} onClick={onClick} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5 ${on ? "border-primary/60 bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent"}`}>{icon}{children}</button>
);

/** Something the model did before answering: open it to see what. */
export const Detail = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <details className="group max-w-full rounded-xl border bg-card/50 px-3 py-2 text-sm">
    <summary className="cursor-pointer text-muted-foreground select-none group-open:mb-2">{title}</summary>
    <div className="space-y-2 text-xs whitespace-pre-wrap text-muted-foreground">{children}</div>
  </details>
);

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Model, sampling, and the three helpers: your data (RAG), reasoning, and MCP tools. */
export function ChatSettings({ open, onClose, st, set, state, tools }: { open: boolean; onClose: () => void; st: Settings; set: (p: Partial<Settings>) => void; state?: typeof State.infer; tools?: typeof McpTools.infer }) {
  const sources = state?.workspace.sources.filter((s) => s.modality === "text") ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>Chat settings</DialogTitle><DialogDescription>Saved in this browser. The toggles under the message box switch each helper on and off.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Model"><NativeSelect className="h-9" value={st.model} onChange={(e) => set({ model: e.target.value })}>
            <option value="latest">latest run</option>
            {state?.adapters.map((a) => <option key={a.name} value={`adapter:${a.name}`}>adapter {a.name}</option>)}
            {state?.runs.map((r) => <option key={r} value={`run:${r}`}>run {r}</option>)}
            {state?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}
          </NativeSelect></Field>
          <Field label="Max tokens"><Input type="number" min={1} max={2000} value={st.n} onChange={(e) => set({ n: e.target.value })} /></Field>
          <Field label="Temperature"><Input type="number" min={0} max={2} step={0.1} value={st.temperature} onChange={(e) => set({ temperature: e.target.value })} /></Field>
        </div>
        <section className="grid gap-1 rounded-lg border p-3">
          <div className="text-sm font-medium">Base prompt</div>
          <p className="text-xs text-muted-foreground">{loadBase() ? <>“{loadBase().slice(0, 90)}{loadBase().length > 90 ? "…" : ""}”</> : "None set."} <Link to="/settings" className="underline">Edit it in Settings → Chat</Link>.</p>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-primary" checked={st.rag} onChange={(e) => set({ rag: e.target.checked })} /> Use my data (retrieval)</label>
          <p className="text-xs text-muted-foreground">Before answering, the best matching passages from your text datasets are put in front of your question, and listed under the answer.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
            <div className="flex flex-wrap gap-x-4 gap-y-1">{sources.length ? sources.map((s) => <label key={s.id} className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-3.5 accent-primary" checked={!st.ragSources.length || st.ragSources.includes(s.id)} onChange={() => set({ ragSources: toggle(st.ragSources.length ? sources.map((x) => x.id) : [], s.id) })} />{s.id}</label>) : <span className="text-xs text-muted-foreground">No text datasets yet.</span>}</div>
            <Field label="Passages"><Input type="number" min={1} max={10} value={st.ragK} onChange={(e) => set({ ragK: e.target.value })} /></Field>
          </div>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-primary" checked={st.think} onChange={(e) => set({ think: e.target.checked })} /> Think first (reasoning)</label>
          <p className="text-xs text-muted-foreground">The model first writes its reasoning after a “### Raciocínio:” heading, then the answer. The reasoning is kept under the answer. It only helps models trained on text in that format; others will ramble. Output inside &lt;think&gt; tags is split off the same way.</p>
          <Field label="Reasoning tokens"><Input className="w-28" type="number" min={1} max={1000} value={st.thinkN} onChange={(e) => set({ thinkN: e.target.value })} /></Field>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-primary" checked={st.tools} onChange={(e) => set({ tools: e.target.checked })} /> Let the model use tools (MCP)</label>
          <p className="text-xs text-muted-foreground">The model is told its tools and may answer with &lt;tool&gt;{"{…}"}&lt;/tool&gt;. The call runs on the model server, the result goes back to the model, up to three times per reply. Models must be trained on this format; for others use “Run a tool” under the message box.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{tools?.length ? tools.map((t) => <label key={t.server} className="flex items-center gap-1.5 text-xs" title={t.error}><input type="checkbox" className="size-3.5 accent-primary" disabled={!!t.error} checked={!st.toolServers.length || st.toolServers.includes(t.server)} onChange={() => set({ toolServers: toggle(st.toolServers.length ? tools.map((x) => x.server) : [], t.server) })} />{t.name} <span className={t.error ? "text-destructive" : "text-muted-foreground"}>({t.error ? "unreachable" : `${t.tools.length} tools`})</span></label>) : <span className="text-xs text-muted-foreground">No MCP servers connected. <Link to="/settings" className="underline">Add one in Settings</Link>.</span>}</div>
        </section>
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Call one MCP tool by hand and, if the result is useful, attach it to your next message as context. */
export function ToolRunner({ open, onClose, tools, onUse }: { open: boolean; onClose: () => void; tools?: typeof McpTools.infer; onUse: (c: Ctx) => void }) {
  const all = (tools ?? []).flatMap((s) => s.tools.map((t) => ({ id: `${s.server}.${t.name}`, server: s.server, ...t })));
  const [pick, setPick] = useState(""), [args, setArgs] = useState("{}"), [res, setRes] = useState<typeof McpResult.infer | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const tool = all.find((t) => t.id === pick) ?? all[0];
  const choose = (id: string) => { setPick(id); setRes(null); setErr(""); const t = all.find((x) => x.id === id); setArgs(JSON.stringify(Object.fromEntries(Object.keys((t?.inputSchema as { properties?: object } | undefined)?.properties ?? {}).map((k) => [k, ""])), null, 2)); };
  useEffect(() => { if (open && all.length && !pick) choose(all[0]!.id); }, [open, all.length]); // start from the first tool's argument skeleton
  const run = async () => {
    if (!tool) return;
    setBusy(true); setErr(""); setRes(null);
    try { setRes(await api(McpResult, "POST", "mcp/call", { server: tool.server, tool: tool.name, args: JSON.parse(args) })); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Run a tool</DialogTitle><DialogDescription>Call a tool from one of your MCP servers yourself. Its result can ride along with your next message.</DialogDescription></DialogHeader>
        {!all.length ? <p className="text-sm text-muted-foreground">No tools available. <Link to="/settings" className="underline">Add an MCP server in Settings</Link>.</p> : (
          <>
            <Field label="Tool"><NativeSelect className="h-9" value={tool?.id ?? ""} onChange={(e) => choose(e.target.value)}>{all.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}</NativeSelect></Field>
            {tool?.description && <p className="text-xs text-muted-foreground">{tool.description}</p>}
            <Field label="Arguments (JSON)"><Textarea className="font-mono text-xs" rows={5} value={args} onChange={(e) => setArgs(e.target.value)} /></Field>
            <div className="flex items-center gap-3"><Button disabled={busy} onClick={() => void run()}>{busy ? "Running…" : "Run"}</Button>{err && <span className="text-sm text-destructive">{err}</span>}</div>
            {res && <pre className={`max-h-56 overflow-auto text-xs ${res.isError ? "text-destructive" : ""}`}>{res.text || "(empty result)"}</pre>}
          </>
        )}
        <DialogFooter><Button variant="ghost" onClick={onClose}>Close</Button><Button disabled={!res || res.isError || !res.text} onClick={() => { onUse({ kind: "tool", label: tool!.id, text: res!.text }); onClose(); }}>Use in next message</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
