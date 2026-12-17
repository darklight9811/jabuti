import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type } from "arktype";
import { Eraser, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { stateQuery } from "../lib/db";
import { Err, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/chat/")({ component: Chat });

const Out = type({ text: "string" });
type Msg = { role: "user" | "assistant"; text: string };

/** The same format the exported annotation instructions use, so instruction-tuned models answer in it. */
const prompt = (turns: Msg[]) => turns.map((m) => (m.role === "user" ? `### Instrução:\n${m.text}\n\n### Resposta:\n` : `${m.text}\n\n`)).join("");
/** A plain language model keeps writing: cut the reply where it starts the next turn. */
const reply = (s: string) => s.split(/<\|fim\|>|### (?:Instrução|Resposta)/)[0]!.trim();

/** Talk to a model: each turn is sent with the conversation so far. The conversation lives in this page only. */
function Chat() {
  const { data } = useQuery(stateQuery());
  const f = useFields({ model: "latest", n: "120", temperature: "0.7", draft: "" });
  const [msgs, setMsgs] = useState<Msg[]>([]), end = useRef<HTMLDivElement>(null);
  const run = useAct(Out, "POST", "generate");
  const can = !!data && data.runs.length + data.bases.length + data.adapters.length > 0;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, run.isPending]);
  const send = () => {
    const text = f.v.draft.trim();
    if (!text || run.isPending || !can) return;
    const turns: Msg[] = [...msgs, { role: "user", text }];
    setMsgs(turns); f.set((p) => ({ ...p, draft: "" }));
    run.mutate({ model: f.v.model, prompt: prompt(turns), n: f.num("n"), temperature: f.num("temperature") }, { onSuccess: (r) => setMsgs((m) => [...m, { role: "assistant", text: reply(r.text) || "…" }]) });
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader crumbs={[{ label: "Chat" }]} title="Chat" description="Talk to one of your models. Small models answer best after training on instructions.">
        {!!msgs.length && <Button variant="outline" onClick={() => { setMsgs([]); run.reset(); }}><Eraser /> Clear</Button>}
      </PageHeader>
      {data && !can && <div className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">There is no model to chat with yet. <Link to="/training" className="underline">Train one</Link> first.</div>}
      <div className="min-h-64 flex-1 space-y-3 overflow-y-auto rounded-lg border bg-card/40 p-4">
        {!msgs.length && can && <p className="py-10 text-center text-sm text-muted-foreground">Say something to start.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : ""}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm whitespace-pre-wrap ${m.role === "user" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>{m.text}</div>
          </div>
        ))}
        {run.isPending && <div className="flex"><div className="rounded-2xl border bg-card px-4 py-2 text-sm text-muted-foreground">thinking…</div></div>}
        <Err m={run} />
        <div ref={end} />
      </div>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <NativeSelect className="h-8 w-auto" aria-label="Model" {...f.bind("model")}>
            <option value="latest">latest run</option>
            {data?.adapters.map((a) => <option key={a.name} value={`adapter:${a.name}`}>adapter {a.name}</option>)}
            {data?.runs.map((r) => <option key={r} value={`run:${r}`}>run {r}</option>)}
            {data?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}
          </NativeSelect>
          <label className="flex items-center gap-1">max tokens <Input className="h-8 w-20" type="number" min={1} max={2000} {...f.bind("n")} /></label>
          <label className="flex items-center gap-1">temperature <Input className="h-8 w-20" type="number" min={0} max={2} step={0.1} {...f.bind("temperature")} /></label>
        </div>
        <div className="flex items-end gap-2">
          <Textarea rows={2} className="min-h-0 flex-1" placeholder={can ? "Write a message. Enter sends, Shift+Enter adds a line." : "No model to chat with yet"} disabled={!can} {...f.bind("draft")} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <Button disabled={!can || run.isPending || !f.v.draft.trim()} onClick={send}><Send /> Send</Button>
        </div>
      </div>
    </div>
  );
}
