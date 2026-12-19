import { Link } from "@tanstack/react-router";
import { type } from "arktype";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Field } from "@/shared/components/field";
import { Chat, Settings } from "@/features/chat/domain/types";
import { loadBase } from "@/features/chat/io/settings";
import { McpTools } from "@/features/mcp/domain/schemas";
import { State } from "@/features/workspace/domain/schemas";

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Model, sampling, and the three helpers: your data (RAG), reasoning, and MCP tools. */
export function ChatSettings({
  open,
  onClose,
  st,
  set,
  state,
  tools,
}: {
  open: boolean;
  onClose: () => void;
  st: Settings;
  set: (p: Partial<Settings>) => void;
  state?: typeof State.infer;
  tools?: typeof McpTools.infer;
}) {
  const sources = state?.workspace.sources.filter((s) => s.modality === "text") ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Chat settings</DialogTitle>
          <DialogDescription>Saved in this browser. The toggles under the message box switch each helper on and off.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Model">
            <NativeSelect className="h-9" value={st.model} onChange={(e) => set({ model: e.target.value })}>
              <option value="latest">latest run</option>
              {state?.training && <option value="training">run in progress</option>}
              {state?.adapters.map((a) => (
                <option key={a.name} value={`adapter:${a.name}`}>
                  adapter {a.name}
                </option>
              ))}
              {state?.runs.map((r) => (
                <option key={r} value={`run:${r}`}>
                  run {r}
                </option>
              ))}
              {state?.bases.map((b) => (
                <option key={b} value={`base:${b}`}>
                  base {b}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Max tokens">
            <Input type="number" min={1} max={2000} value={st.n} onChange={(e) => set({ n: e.target.value })} />
          </Field>
          <Field label="Temperature">
            <Input type="number" min={0} max={2} step={0.1} value={st.temperature} onChange={(e) => set({ temperature: e.target.value })} />
          </Field>
        </div>
        <section className="grid gap-1 rounded-lg border p-3">
          <div className="text-sm font-medium">Base prompt</div>
          <p className="text-xs text-muted-foreground">
            {loadBase() ? (
              <>
                “{loadBase().slice(0, 90)}
                {loadBase().length > 90 ? "…" : ""}”
              </>
            ) : (
              "None set."
            )}{" "}
            <Link to="/settings" className="underline">
              Edit it in Settings → Chat
            </Link>
            .
          </p>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4 accent-primary" checked={st.rag} onChange={(e) => set({ rag: e.target.checked })} /> Use my data (retrieval)
          </label>
          <p className="text-xs text-muted-foreground">Before answering, the best matching passages from your text datasets are put in front of your question, and listed under the answer.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {sources.length ? (
                sources.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-primary"
                      checked={!st.ragSources.length || st.ragSources.includes(s.id)}
                      onChange={() => set({ ragSources: toggle(st.ragSources.length ? sources.map((x) => x.id) : [], s.id) })}
                    />
                    {s.id}
                  </label>
                ))
              ) : (
                <span className="text-xs text-muted-foreground">No text datasets yet.</span>
              )}
            </div>
            <Field label="Passages">
              <Input type="number" min={1} max={10} value={st.ragK} onChange={(e) => set({ ragK: e.target.value })} />
            </Field>
          </div>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4 accent-primary" checked={st.think} onChange={(e) => set({ think: e.target.checked })} /> Think first (reasoning)
          </label>
          <p className="text-xs text-muted-foreground">
            The model first writes its reasoning after a “### Raciocínio:” heading, then the answer. The reasoning is kept under the answer. It only helps models trained on text in that format; others
            will ramble. Output inside &lt;think&gt; tags is split off the same way.
          </p>
          <Field label="Reasoning tokens">
            <Input className="w-28" type="number" min={1} max={1000} value={st.thinkN} onChange={(e) => set({ thinkN: e.target.value })} />
          </Field>
        </section>
        <section className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4 accent-primary" checked={st.tools} onChange={(e) => set({ tools: e.target.checked })} /> Let the model use tools (MCP)
          </label>
          <p className="text-xs text-muted-foreground">
            The model is told its tools and may answer with &lt;tool&gt;{"{…}"}&lt;/tool&gt;. The call runs on the model server, the result goes back to the model, up to three times per reply. Models
            must be trained on this format; for others use “Run a tool” under the message box.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {tools?.length ? (
              tools.map((t) => (
                <label key={t.server} className="flex items-center gap-1.5 text-xs" title={t.error}>
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    disabled={!!t.error}
                    checked={!st.toolServers.length || st.toolServers.includes(t.server)}
                    onChange={() => set({ toolServers: toggle(st.toolServers.length ? tools.map((x) => x.server) : [], t.server) })}
                  />
                  {t.name} <span className={t.error ? "text-destructive" : "text-muted-foreground"}>({t.error ? "unreachable" : `${t.tools.length} tools`})</span>
                </label>
              ))
            ) : (
              <span className="text-xs text-muted-foreground">
                No MCP servers connected.{" "}
                <Link to="/settings" className="underline">
                  Add one in Settings
                </Link>
                .
              </span>
            )}
          </div>
        </section>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
