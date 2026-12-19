import { Logo } from "@/shared/components/logo";
import { Link } from "@tanstack/react-router";
import { ArrowUp, BookOpen, Brain, MessageSquare, Paperclip, PanelLeftClose, PanelLeftOpen, Pencil, Plug, Plus, RotateCcw, Search, SlidersHorizontal, Trash2, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { DocsButton } from "@/features/shell/ui/docs-button";
import { Resizer, useWidth } from "@/shared/components/resizer";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { mb } from "@/shared/lib/format";
import { Att, Ctx, Call, Msg, Chat, Settings, Part, SUGGESTIONS } from "@/features/chat/domain/types";
import { useStoredChats } from "@/features/chat/io/hooks";
import { generate, searchData } from "@/features/chat/io/query";
import { loadSettings, saveSettings, loadBase } from "@/features/chat/io/settings";
import { chatStore } from "@/features/chat/io/store";
import { byGroup } from "@/features/chat/helpers/groups";
import { attach } from "@/features/chat/helpers/media";
import { clean, splitThink, parseCall, toolBlock, partsOf, cleanTitle } from "@/features/chat/helpers/prompt";
import { Attachment } from "@/features/chat/ui/attachment";
import { ChatSettings } from "@/features/chat/ui/chat-settings-dialog";
import { Chip } from "@/features/chat/ui/chip";
import { Detail } from "@/features/chat/ui/detail";
import { ToolRunner } from "@/features/chat/ui/tool-runner";
import { useMcpServers, useMcpTools } from "@/features/mcp/io/hooks";
import { callMcpTool } from "@/features/mcp/io/query";
import { sources } from "@/features/workspace/io/collections";
import { useServerState } from "@/features/workspace/io/hooks";

const uid = () => crypto.randomUUID();
const dots = (
  <span className="flex gap-1">
    {[0, 1, 2].map((i) => (
      <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 0.15}s` }} />
    ))}
  </span>
);
const Avatar = () => (
  <div className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15">
    <Logo />
  </div>
);

/** Talk to a model. Conversations are kept in this browser (IndexedDB). Helpers: your data (retrieval), reasoning, MCP tools. */
export function ChatPage() {
  const { data } = useServerState();
  const [st, setSt] = useState<Settings>(loadSettings),
    set = (p: Partial<Settings>) =>
      setSt((s) => {
        const n = { ...s, ...p };
        saveSettings(n);
        return n;
      });
  const [chats, setChats] = useState<Chat[]>([]),
    ref = useRef<Chat[]>([]),
    [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null),
    [naming, setNaming] = useState<string | null>(null),
    [q, setQ] = useState("");
  const [draft, setDraft] = useState(""),
    [files, setFiles] = useState<Att[]>([]),
    [pending, setPending] = useState<Ctx[]>([]),
    [fileErr, setFileErr] = useState("");
  const [partial, setPartial] = useState(""); // the reply as it is being written
  const [dlg, setDlg] = useState<"settings" | "tool" | null>(null);
  const rail = useWidth("jabuti-chat-rail-w", 256, 200, 480),
    [hidden, setHidden] = useState(() => localStorage.getItem("jabuti-chat-rail") === "off");
  const toggleRail = () =>
    setHidden((h) => {
      localStorage.setItem("jabuti-chat-rail", h ? "on" : "off");
      return !h;
    });
  const end = useRef<HTMLDivElement>(null),
    pick = useRef<HTMLInputElement>(null),
    box = useRef<HTMLTextAreaElement>(null),
    idx = useRef(-1),
    stash = useRef("");

  const servers = useMcpServers(),
    haveServers = !!servers.data?.servers.some((s) => s.enabled);
  const tools = useMcpTools(haveServers && (st.tools || dlg !== null)); // connecting starts stdio servers, so only when needed
  const toolList = st.tools
    ? (tools.data ?? []).filter((s) => !s.error && (!st.toolServers.length || st.toolServers.includes(s.server))).flatMap((s) => s.tools.map((tool) => ({ server: s.server, tool })))
    : [];
  // the saved choice can point to a model that was deleted since
  const gone =
    !!data &&
    st.model !== "latest" &&
    !(st.model === "training" && data.training) &&
    ![...data.runs.map((r) => `run:${r}`), ...data.bases.map((b) => `base:${b}`), ...data.adapters.map((a) => `adapter:${a.name}`)].includes(st.model);
  const model = gone ? "latest" : st.model;
  const textSources = data?.workspace.sources.filter((s) => s.modality === "text") ?? [];
  const can = !!data && (!!data.training || data.runs.length + data.bases.length + data.adapters.length > 0);
  const active = chats.find((c) => c.id === activeId) ?? null,
    msgs = active?.msgs ?? [],
    last = msgs.at(-1);
  const past = chats
    .flatMap((c) => c.msgs)
    .filter((m) => m.role === "user" && m.text)
    .sort((a, b) => b.at - a.at)
    .map((m) => m.text);

  useStoredChats((l) => {
    ref.current = l;
    setChats(l);
  });
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, busy, activeId, partial]);
  useEffect(() => {
    const el = box.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  }, [draft]);

  /** Change one chat and keep the copy in IndexedDB in step. */
  const patch = (id: string, fn: (c: Chat) => Chat) => {
    const cur = ref.current.find((c) => c.id === id);
    if (!cur) return;
    const next = { ...fn(cur), at: Date.now() };
    ref.current = ref.current.map((c) => (c.id === id ? next : c));
    setChats(ref.current);
    void chatStore.put(next);
  };
  const gen = (parts: Part[], n: number, temperature = Number(st.temperature), onText?: (text: string) => void) => generate({ model, parts, n, temperature }, onText);
  const write = (parts: Part[], n: number) => {
    setPartial("");
    return gen(parts, n, undefined, setPartial);
  };

  /** Let the model pick the chat's name. Small models often write noise, then the first message stays as the name. */
  const nameChat = async (id: string) => {
    const first = ref.current.find((c) => c.id === id)?.msgs.find((m) => m.role === "user");
    if (!first?.text) return patch(id, (c) => ({ ...c, titled: true }));
    setNaming(id);
    try {
      const r = await gen([{ text: `### Instrução:\nEscreva um título curto para esta conversa: ${first.text.slice(0, 200)}\n\n### Resposta:\n` }], 14, 0.3),
        t = cleanTitle(r.text);
      patch(id, (c) => ({ ...c, titled: true, ...(t ? { title: t } : {}) }));
    } catch {
      patch(id, (c) => ({ ...c, titled: true }));
    } finally {
      setNaming(null);
    }
  };

  const ask = async (id: string) => {
    const get = () => ref.current.find((c) => c.id === id)!;
    setBusy("Thinking");
    try {
      const u = get().msgs.at(-1)!,
        n = Number(st.n) || 120;
      if (st.rag && u.text && !u.context?.some((x) => x.kind === "data")) {
        // passages from your datasets
        setBusy("Searching your data");
        const { hits } = await searchData({ query: u.text, sources: st.ragSources.length ? st.ragSources : undefined, k: Number(st.ragK) || 3 });
        if (hits.length)
          patch(id, (c) => ({
            ...c,
            msgs: c.msgs.map((m) => (m.id === u.id ? { ...m, context: [...(m.context ?? []), ...hits.map((h): Ctx => ({ kind: "data", label: `${h.source} / ${h.file}`, text: h.text }))] } : m)),
          }));
      }
      const tb = toolBlock(toolList),
        persona = loadBase(),
        base = (tail: string) => partsOf(get().msgs, tb, tail, persona);
      let head = "### Resposta:\n",
        reasoning = "";
      if (st.think) {
        setBusy("Reasoning");
        reasoning = clean((await write(base("### Raciocínio:\n"), Number(st.thinkN) || 80)).text);
        setPartial("");
        head = `### Raciocínio:\n${reasoning}\n\n### Resposta:\n`;
      }
      setBusy("Writing");
      const calls: Call[] = [];
      let r = await write(base(head), n);
      for (let round = 0; round < 3 && st.tools; round++) {
        // the model asks for a tool: run it, give the result back, let it continue
        const call = parseCall(r.text);
        if (!call) break;
        setPartial("");
        setBusy(`Using ${call.server}.${call.tool}`);
        const res = await callMcpTool({ server: call.server, tool: call.tool, args: call.args }).catch((e: Error) => ({ text: e.message, isError: true }));
        calls.push({ server: call.server, tool: call.tool, args: call.args, result: res.text, isError: res.isError });
        head += `${call.raw}\n\n### Resultado:\n${res.text.slice(0, 800)}\n\n### Resposta:\n`;
        setBusy("Writing");
        r = await write(base(head), n);
      }
      const think = splitThink(r.text),
        text = clean(think.text.replace(/<tool>[\s\S]*?<\/tool>/g, "")),
        why = [reasoning, think.reasoning].filter(Boolean).join("\n\n"),
        // a call nobody will run would otherwise leave a bare "…"
        unrun = !text && !st.tools && !!parseCall(think.text);
      patch(id, (c) => ({
        ...c,
        msgs: [
          ...c.msgs,
          {
            id: uid(),
            role: "assistant",
            text: text || "…",
            ...(unrun ? { note: "The model asked for a tool. Turn on Tools under the message box to let it run." } : {}),
            at: Date.now(),
            ...(why ? { reasoning: why } : {}),
            ...(calls.length ? { calls } : {}),
            ...(r.ctx && r.promptTokens && r.promptTokens > r.ctx ? { note: `Only the last ${r.ctx} of ${r.promptTokens} prompt tokens fit this model's context window.` } : {}),
          },
        ],
      }));
      setBusy(null);
      if (!get().titled) void nameChat(id);
    } catch (e) {
      patch(id, (c) => ({ ...c, msgs: [...c.msgs, { id: uid(), role: "assistant", text: "", at: Date.now(), error: (e as Error).message }] }));
    } finally {
      setBusy(null);
      setPartial("");
    }
  };

  const send = (override?: string) => {
    const text = (override ?? draft).trim();
    if ((!text && !files.length && !pending.length) || busy || !can) return;
    const msg: Msg = { id: uid(), role: "user", text, at: Date.now(), ...(files.length ? { files } : {}), ...(pending.length ? { context: pending } : {}) };
    let id = activeId;
    if (!id) {
      id = uid();
      const c: Chat = { id, title: (text || files[0]?.name || "New chat").slice(0, 40), at: Date.now(), msgs: [msg] };
      ref.current = [c, ...ref.current];
      setChats(ref.current);
      void chatStore.put(c);
      setActiveId(id);
    } else patch(id, (c) => ({ ...c, msgs: [...c.msgs, msg] }));
    setFiles([]);
    setPending([]);
    setDraft("");
    idx.current = -1;
    void ask(id);
  };
  const retry = () => {
    if (!active || busy) return;
    if (last?.role === "assistant") patch(active.id, (c) => ({ ...c, msgs: c.msgs.slice(0, -1) }));
    void ask(active.id);
  };
  const add = async (list: FileList | File[]) => {
    setFileErr("");
    for (const file of list)
      await attach(file).then(
        (a) => setFiles((p) => [...p, a]),
        (e: Error) => setFileErr(e.message),
      );
  };
  const remove = (c: Chat) => {
    if (!confirm(`Delete "${c.title}"?`)) return;
    ref.current = ref.current.filter((x) => x.id !== c.id);
    setChats(ref.current);
    void chatStore.del(c.id);
    if (activeId === c.id) setActiveId(null);
  };
  const rename = (c: Chat) => {
    const t = prompt("Rename this chat", c.title)?.trim();
    if (t) patch(c.id, (x) => ({ ...x, title: t, titled: true }));
  };
  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    } else if (e.key === "ArrowUp" && past.length && (idx.current >= 0 || e.currentTarget.selectionStart === 0)) {
      // walk back through what you sent before
      e.preventDefault();
      if (idx.current < 0) stash.current = draft;
      idx.current = Math.min(past.length - 1, idx.current + 1);
      setDraft(past[idx.current]!);
    } else if (e.key === "ArrowDown" && idx.current >= 0) {
      e.preventDefault();
      idx.current -= 1;
      setDraft(idx.current < 0 ? stash.current : past[idx.current]!);
    }
  };
  const shown = chats.filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase()));
  const nTools = toolList.length;

  return (
    <div className="flex h-full min-h-0">
      <aside
        className={`${hidden ? "md:hidden" : "md:flex"} hidden shrink-0 flex-col gap-3 rounded-xl border bg-card/40 p-3 md:w-[var(--rail)]`}
        style={{ "--rail": `${rail.w}px` } as React.CSSProperties}
      >
        <Button onClick={() => setActiveId(null)} disabled={!active}>
          <Plus /> New chat
        </Button>
        <div className="relative">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input className="h-9 pl-8" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto [color-scheme:dark]">
          {!chats.length && <p className="px-1 text-xs text-muted-foreground">Your conversations will be listed here.</p>}
          {byGroup(shown).map(([g, list]) => (
            <div key={g}>
              <h3 className="mb-1 px-2 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">{g}</h3>
              {list.map((c) => (
                <div key={c.id} className={`group flex items-center rounded-lg border-l-2 hover:bg-accent ${c.id === activeId ? "border-primary bg-accent" : "border-transparent"}`}>
                  <button onClick={() => setActiveId(c.id)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-sm">
                    <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{c.title}</span>
                    {naming === c.id && <span className="ml-auto">{dots}</span>}
                  </button>
                  <button
                    aria-label={`Delete ${c.title}`}
                    className="mr-1 rounded-md p-1.5 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                    onClick={() => remove(c)}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </aside>

      {!hidden && <Resizer width={rail.w} onChange={rail.set} onReset={rail.reset} label="Resize the chat list" />}
      <section className={`flex min-w-0 flex-1 flex-col ${hidden ? "md:pl-0" : ""}`}>
        <header className="flex items-center gap-2 border-b pb-3">
          <Button
            size="sm"
            variant="ghost"
            className="hidden h-8 px-2 md:inline-flex"
            aria-label={hidden ? "Show chat list" : "Hide chat list"}
            title={hidden ? "Show chat list" : "Hide chat list"}
            onClick={toggleRail}
          >
            {hidden ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
          <NativeSelect className="h-9 w-40 md:hidden" aria-label="Conversation" value={activeId ?? ""} onChange={(e) => setActiveId(e.target.value || null)}>
            <option value="">New chat</option>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </NativeSelect>
          <div className="hidden min-w-0 flex-1 md:block">
            <h1 className="truncate text-lg font-semibold">{active?.title ?? "New chat"}</h1>
            <p className="text-xs text-muted-foreground">
              {model === "latest" ? "latest run" : model === "training" ? "run in progress" : model}
              {loadBase() ? " · base prompt" : ""}
              {st.rag ? " · my data" : ""}
              {st.think ? " · reasoning" : ""}
              {st.tools ? " · tools" : ""}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {active && (
              <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => rename(active)}>
                <Pencil /> <span className="hidden lg:inline">Rename</span>
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => setDlg("settings")}>
              <SlidersHorizontal /> <span className="hidden lg:inline">Settings</span>
            </Button>
            <DocsButton />
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto [color-scheme:dark]">
          <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-5 py-6">
            {!msgs.length && (
              <div className="m-auto grid justify-items-center gap-4 py-10 text-center">
                <div className="grid size-16 place-items-center rounded-2xl bg-primary/15">
                  <Logo className="size-11" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold">{can ? "How can I help?" : "No model to talk to yet"}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {can ? (
                      "Ask something, attach an image or audio, or turn on a helper below."
                    ) : (
                      <>
                        Train or import a model to start.{" "}
                        <Link to="/training" className="underline">
                          Go to Training
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                {can && (
                  <div className="flex flex-wrap justify-center gap-2">
                    {SUGGESTIONS.map((s) => (
                      <button key={s} onClick={() => send(s)} className="rounded-full border px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {msgs.map((m, i) => {
              const mine = m.role === "user",
                tail = i === msgs.length - 1;
              return (
                <div key={m.id} className={`group flex gap-3 ${mine ? "justify-end" : ""}`}>
                  {!mine && <Avatar />}
                  <div className={`flex min-w-0 max-w-[85%] flex-col gap-2 ${mine ? "items-end" : "items-start"}`}>
                    {m.files?.map((a, j) => (
                      <Attachment key={j} a={a} />
                    ))}
                    {m.reasoning && <Detail title="Reasoning">{m.reasoning}</Detail>}
                    {m.calls?.map((c, j) => (
                      <Detail
                        key={j}
                        title={
                          <span className="inline-flex items-center gap-1.5">
                            <Wrench className="size-3.5" /> Used {c.server}.{c.tool}
                            {c.isError && <span className="text-destructive"> (failed)</span>}
                          </span>
                        }
                      >{`Arguments: ${JSON.stringify(c.args)}\n\n${c.result}`}</Detail>
                    ))}
                    {m.error ? (
                      <div className="rounded-2xl border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{m.error}</div>
                    ) : (
                      !!m.text && (
                        <div translate="no" className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${mine ? "bg-primary text-primary-foreground" : "border bg-card"}`}>
                          {m.text}
                        </div>
                      )
                    )}
                    {!!m.context?.length && (
                      <Detail
                        title={
                          <span className="inline-flex items-center gap-1.5">
                            {m.context[0]!.kind === "data" ? <BookOpen className="size-3.5" /> : <Plug className="size-3.5" />}
                            {m.context.length}{" "}
                            {m.context[0]!.kind === "data" ? (m.context.length === 1 ? "passage" : "passages") + " from your data" : m.context.length === 1 ? "tool result" : "tool results"}
                          </span>
                        }
                      >
                        {m.context.map((c, j) => (
                          <div key={j}>
                            <div className="font-medium text-foreground">
                              [{j + 1}] {c.label}
                            </div>
                            {c.text.slice(0, 400)}
                            {c.text.length > 400 ? "…" : ""}
                          </div>
                        ))}
                      </Detail>
                    )}
                    {m.note && <p className="text-xs text-muted-foreground">{m.note}</p>}
                    <div className="flex items-center gap-1 text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <span>{new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                      {!!m.text && <CopyButton text={m.text} />}
                      {tail && !busy && can && (
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={retry}>
                          <RotateCcw /> Retry
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {busy && (
              <div className="flex items-center gap-3">
                <Avatar />
                {clean(partial) ? (
                  <div translate="no" className="min-w-0 max-w-[85%] rounded-2xl border bg-card px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                    {clean(partial)}
                  </div>
                ) : (
                  <div className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-2.5 text-sm text-muted-foreground">
                    {dots}
                    {busy}
                  </div>
                )}
              </div>
            )}
            <div ref={end} />
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl pt-2">
          <div className="rounded-2xl border bg-card shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-ring/40">
            {(!!files.length || !!pending.length || fileErr) && (
              <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
                {files.map((a, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-full border bg-background py-0.5 pr-1 pl-3 text-xs">
                    {a.kind === "image" ? "🖼" : "🔊"} {a.name.slice(0, 24)}
                    <button aria-label="Remove" className="rounded-full p-1 hover:bg-accent" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {pending.map((c, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 py-0.5 pr-1 pl-3 text-xs text-primary">
                    <Plug className="size-3" /> {c.label}
                    <button aria-label="Remove" className="rounded-full p-1 hover:bg-primary/20" onClick={() => setPending((p) => p.filter((_, j) => j !== i))}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {fileErr && <span className="text-xs text-destructive">{fileErr}</span>}
              </div>
            )}
            <textarea
              ref={box}
              rows={1}
              disabled={!can}
              value={draft}
              placeholder={can ? "Write a message. Enter sends, Shift+Enter adds a line, ↑ brings back your last one." : "No model to talk to yet"}
              className="block max-h-52 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
              onChange={(e) => {
                idx.current = -1;
                setDraft(e.target.value);
              }}
              onKeyDown={keys}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  void add(e.clipboardData.files);
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
              <input
                ref={pick}
                type="file"
                accept="image/*,audio/*"
                multiple
                hidden
                onChange={(e) => {
                  void add(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-8 px-2"
                aria-label="Attach an image or audio file"
                title="Attach an image or audio file"
                disabled={!can}
                onClick={() => pick.current?.click()}
              >
                <Paperclip />
              </Button>
              <Chip
                on={st.rag}
                icon={<BookOpen />}
                disabled={!textSources.length}
                title={textSources.length ? "Search my text datasets before answering" : "Add a text dataset first"}
                onClick={() => set({ rag: !st.rag })}
              >
                My data
              </Chip>
              <Chip on={st.think} icon={<Brain />} title="Write reasoning before the answer" onClick={() => set({ think: !st.think })}>
                Think
              </Chip>
              <Chip
                on={st.tools}
                icon={<Wrench />}
                disabled={!haveServers}
                title={haveServers ? "Let the model call MCP tools" : "Add an MCP server in Settings"}
                onClick={() => set({ tools: !st.tools })}
              >
                Tools{st.tools && tools.isSuccess ? ` (${nTools})` : ""}
              </Chip>
              {haveServers && (
                <Button size="sm" variant="ghost" className="h-8 px-2 text-xs text-muted-foreground" onClick={() => setDlg("tool")}>
                  <Plug /> Run a tool
                </Button>
              )}
              <Button className="ml-auto size-9 rounded-full p-0" aria-label="Send" disabled={!can || !!busy || (!draft.trim() && !files.length && !pending.length)} onClick={() => send()}>
                <ArrowUp />
              </Button>
            </div>
          </div>
          <p className="pt-1.5 text-center text-[11px] text-muted-foreground">Small models make mistakes and can ramble. Replies come from the model you trained.</p>
        </div>
      </section>

      <ChatSettings open={dlg === "settings"} onClose={() => setDlg(null)} st={{ ...st, model }} set={set} state={data} tools={tools.data} />
      <ToolRunner open={dlg === "tool"} onClose={() => setDlg(null)} tools={tools.data} onUse={(c) => setPending((p) => [...p, c])} />
    </div>
  );
}
