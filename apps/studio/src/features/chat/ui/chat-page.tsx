import { confirmAsk, promptAsk } from "@/shared/components/dialogs";
import { Logo } from "@/shared/components/logo";
import { Link } from "@tanstack/react-router";
import { ArrowUp, BookOpen, Check, Brain, Code2, Cpu, FolderPlus, GitBranch, MessagesSquare, Paperclip, Pencil, Plug, Plus, RotateCcw, Search, SlidersHorizontal, Wrench, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { DocsButton } from "@/features/shell/ui/docs-button";
import { Resizer, useWidth } from "@/shared/components/resizer";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { CHAT_RAIL, NAV_FOLDED, setFlag, useFlag } from "@/shared/lib/flag";
import { mb } from "@/shared/lib/format";
import { Att, Ctx, Call, Msg, Chat, Settings, Part, SUGGESTIONS } from "@/features/chat/domain/types";
import { useStoredChats } from "@/features/chat/io/hooks";
import { generate, searchData } from "@/features/chat/io/query";
import { loadSettings, saveSettings, loadBase } from "@/features/chat/io/settings";
import { chatStore } from "@/features/chat/io/store";
import { saveFolders, useFolders } from "@/features/chat/io/folders";
import { ChatTree } from "@/features/chat/ui/chat-tree";
import { attach } from "@/features/chat/helpers/media";
import { clean, splitThink, parseCall, toolBlock, partsOf, cleanTitle, compactPrompt, summaryOf, usageOf } from "@/features/chat/helpers/prompt";
import { Attachment } from "@/features/chat/ui/attachment";
import { ChatSettings } from "@/features/chat/ui/chat-settings-dialog";
import { ContextMenu } from "@/features/chat/ui/context-menu";
import { Chip } from "@/features/chat/ui/chip";
import { codeBlock, reply } from "@/features/chat/app/agent";
import { Markdown } from "./markdown";
import { Detail } from "@/features/chat/ui/detail";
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

/** Where the chat was compacted, with the summary the model now reads in place of what is above. */
const CompactMark = ({ c }: { c: NonNullable<Chat["compacted"]> }) => (
  <div className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
    <div className="flex w-full items-center gap-3 before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">Chat compacted</div>
    <Detail title={c.written ? "Summary written by the model" : "Summary cut from the messages"}>
      <span translate="no" className="whitespace-pre-wrap">
        {c.summary}
      </span>
    </Detail>
  </div>
);

/** Talk to a model. Conversations are kept in this browser (IndexedDB). Helpers: your data (retrieval), reasoning, MCP tools. */
export function ChatPage() {
  const { data } = useServerState();
  const [st, setSt] = useState<Settings>(() => ({ ...loadSettings(), model: "latest" })), // the page opens on a new chat
    set = (p: Partial<Settings>) =>
      setSt((s) => {
        const n = { ...s, ...p };
        saveSettings(n);
        return n;
      });
  const [chats, setChats] = useState<Chat[]>([]),
    ref = useRef<Chat[]>([]),
    folders = useFolders(),
    [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null),
    [naming, setNaming] = useState<string | null>(null),
    [q, setQ] = useState("");
  const [draft, setDraft] = useState(""),
    [files, setFiles] = useState<Att[]>([]),
    [fileErr, setFileErr] = useState("");
  const [partial, setPartial] = useState(""); // the reply as it is being written
  const [dlg, setDlg] = useState<"settings" | null>(null);
  /** Every new chat starts on the latest model; another can still be picked in Settings. */
  const newChat = () => {
    setActiveId(null);
    set({ model: "latest" });
  };
  const rail = useWidth("jabuti-chat-rail-w", 256, 200, 480),
    hidden = useFlag(CHAT_RAIL) === "off",
    navOpen = useFlag(NAV_FOLDED) !== "1";
  // one sidebar at a time: opening the list folds the studio sidebar, and arriving with both open keeps the sidebar
  const toggleRail = () => {
    if (hidden) setFlag(NAV_FOLDED, "1");
    setFlag(CHAT_RAIL, hidden ? "on" : "off");
  };
  useEffect(() => {
    if (!hidden && navOpen) setFlag(CHAT_RAIL, "off");
  }, []);
  const end = useRef<HTMLDivElement>(null),
    pick = useRef<HTMLInputElement>(null),
    box = useRef<HTMLTextAreaElement>(null),
    idx = useRef(-1),
    stash = useRef("");

  const servers = useMcpServers(),
    haveServers = !!servers.data?.servers.some((s) => s.enabled);
  const tools = useMcpTools(haveServers && (st.tools || st.code || dlg !== null)); // connecting starts stdio servers, so only when needed
  const toolList =
    st.tools || st.code
      ? (tools.data ?? []).filter((s) => !s.error && (!st.toolServers.length || st.toolServers.includes(s.server))).flatMap((s) => s.tools.map((tool) => ({ server: s.server, tool })))
      : [];
  /** What the model is told about its tools. */
  const toolText = st.code && toolList.length ? codeBlock(toolList) : toolBlock(toolList);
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

  /** Like /compact: the model sums up the messages before `upTo`, and from then on gets that summary instead of them. */
  const compact = async (id: string, upTo: number, focus = "") => {
    const c = ref.current.find((x) => x.id === id)!,
      from = c.compacted?.upTo ?? 0;
    if (upTo <= from) return;
    setBusy("Compacting");
    const older = c.msgs.slice(from, upTo),
      before = c.compacted?.summary,
      // about two characters a token, leaving room for the summary itself
      r = await gen([{ text: compactPrompt(older, before, focus, Math.max(400, (c.usage?.ctx ?? 1024) * 2 - 300)) }], 100, 0.2);
    patch(id, (x) => ({ ...x, compacted: { upTo, ...summaryOf(r.text, older, before) } }));
  };
  /** Compaction asked for by hand, from the menu or "/compact". */
  const compactNow = (focus = "") => {
    if (!active || busy) return;
    void compact(active.id, active.msgs.length, focus)
      .catch((e: Error) => patch(active.id, (c) => ({ ...c, msgs: [...c.msgs, { id: uid(), role: "assistant", text: "", at: Date.now(), error: e.message }] })))
      .finally(() => setBusy(null));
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
      const persona = loadBase(),
        base = (tail: string) => partsOf(get().msgs.slice(get().compacted?.upTo ?? 0), toolText, tail, persona, get().compacted?.summary),
        measured = get().usage;
      // past the chosen fill, everything before this message is compacted
      if (measured && st.compact !== "off" && usageOf(get().msgs, get().compacted, persona, toolText, n, measured.ratio).total >= (measured.ctx * Number(st.compact)) / 100) {
        await compact(id, get().msgs.length - 1);
        setBusy("Thinking");
      }
      let head = "### Resposta:\n",
        reasoning = "";
      if (st.think) {
        setBusy("Reasoning");
        reasoning = clean((await write(base("### Raciocínio:\n"), Number(st.thinkN) || 80)).text);
        setPartial("");
        head = `### Raciocínio:\n${reasoning}\n\n### Resposta:\n`;
      }
      setBusy("Writing");
      // TanStack AI runs the model and whatever it calls (MCP tools, or TypeScript in code mode), then lets it continue
      let r = { text: "" } as Awaited<ReturnType<typeof gen>>,
        chars = 0;
      const { text: answer, used: calls } = await reply({
        user: u.text,
        tools: st.tools || st.code ? toolList : [],
        code: st.code,
        runTool: (call) => {
          setPartial("");
          setBusy(`Using ${call.server}.${call.tool}`);
          return callMcpTool(call);
        },
        write: async (ran) => {
          setBusy("Writing");
          const parts = base(head + ran);
          chars = parts.reduce((s, p) => s + ("text" in p ? p.text.length : 0), 0);
          r = await write(parts, n);
          return r.text;
        },
      });
      const think = splitThink(answer),
        text = clean(think.text.replace(/<tool>[\s\S]*?<\/tool>/g, "")),
        // a model never taught to reason just starts answering: showing that twice helps nobody
        why = [reasoning, think.reasoning].filter((x) => x && !text.startsWith(x.slice(0, 40))).join("\n\n"),
        // a call nobody will run would otherwise leave a bare "…"
        unrun = !text && !st.tools && !st.code && !!parseCall(think.text);
      patch(id, (c) => ({
        ...c,
        ...(r.promptTokens && chars ? { usage: { ratio: r.promptTokens / chars, ctx: r.ctx ?? c.usage?.ctx ?? 0 } } : {}),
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
            ...(r.dropped ? { note: "Older messages no longer fit this model's context window and were left out." } : {}),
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
    const text = (override ?? draft).trim(),
      command = /^\/compact(\s+[\s\S]*)?$/.exec(text);
    if (command && !busy) {
      setDraft("");
      return compactNow(command[1]?.trim());
    }
    if ((!text && !files.length) || busy || !can) return;
    const msg: Msg = { id: uid(), role: "user", text, at: Date.now(), ...(files.length ? { files } : {}) };
    let id = activeId;
    if (!id) {
      id = uid();
      const c: Chat = { id, title: (text || files[0]?.name || "New chat").slice(0, 40), at: Date.now(), msgs: [msg] };
      ref.current = [c, ...ref.current];
      setChats(ref.current);
      void chatStore.put(c);
      setActiveId(id);
    } else patch(id, (c) => ({ ...c, msgs: [...c.msgs, msg], ...(c.msgs.length ? {} : { title: (text || files[0]?.name || c.title).slice(0, 40) }) }));
    setFiles([]);
    setDraft("");
    idx.current = -1;
    void ask(id);
  };
  const retry = () => {
    if (!active || busy) return;
    // a summary that covers the message being answered again cannot stay
    if (last?.role === "assistant") patch(active.id, (c) => ({ ...c, msgs: c.msgs.slice(0, -1), compacted: (c.compacted?.upTo ?? 0) < c.msgs.length - 1 ? c.compacted : undefined }));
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
  /** Put a chat under another chat (as a thread), under a folder, or at the top. The list order is by activity, so this does not count as one. */
  const moveChat = (id: string, to?: string) => {
    const cur = ref.current.find((c) => c.id === id);
    if (!cur) return;
    const next = { ...cur, parent: to };
    ref.current = ref.current.map((c) => (c.id === id ? next : c));
    setChats(ref.current);
    void chatStore.put(next);
  };
  /** A thread: a new chat under `from`, holding its messages up to and including `upTo` (none: an empty one). */
  const thread = (from: Chat, upTo?: string) => {
    const cut = upTo ? from.msgs.findIndex((m) => m.id === upTo) + 1 : 0,
      c: Chat = { id: uid(), title: cut ? from.title : "New thread", at: Date.now(), msgs: from.msgs.slice(0, cut), parent: from.id, ...(cut ? { titled: true } : {}) };
    ref.current = [c, ...ref.current];
    setChats(ref.current);
    void chatStore.put(c);
    setActiveId(c.id);
  };
  const newFolder = async () => {
    const name = (await promptAsk("Name of the folder"))?.trim();
    if (name) saveFolders([...folders, { id: uid(), name }]);
  };
  const remove = async (c: Chat) => {
    if (!(await confirmAsk(`Delete "${c.title}"?${ref.current.some((x) => x.parent === c.id) ? " Its threads move up one level." : ""}`))) return;
    // its threads take its place
    ref.current.filter((x) => x.parent === c.id).forEach((x) => moveChat(x.id, c.parent));
    ref.current = ref.current.filter((x) => x.id !== c.id);
    setChats(ref.current);
    void chatStore.del(c.id);
    if (activeId === c.id) newChat();
  };
  const rename = async (c: Chat) => {
    const t = (await promptAsk("Rename this chat", c.title))?.trim();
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
  const nTools = toolList.length;
  /** The models that can answer, as the settings dialog lists them. */
  const models = [
    { value: "latest", label: "latest run" },
    ...(data?.training ? [{ value: "training", label: "run in progress" }] : []),
    ...(data?.adapters ?? []).map((a) => ({ value: `adapter:${a.name}`, label: `adapter ${a.name}` })),
    ...(data?.runs ?? []).map((r) => ({ value: `run:${r}`, label: `run ${r}` })),
    ...(data?.bases ?? []).map((b) => ({ value: `base:${b}`, label: `base ${b}` })),
  ];
  /** The helpers under the message box: what each does, and whether it can be turned on now. */
  const helpers = [
    { key: "rag", label: "Search", icon: <Search />, disabled: !textSources.length, title: textSources.length ? "Search my text datasets before answering" : "Add a text dataset first" },
    { key: "think", label: "Think", icon: <Brain />, disabled: false, title: "Write reasoning before the answer" },
    { key: "tools", label: "Tools", icon: <Wrench />, disabled: !haveServers, title: haveServers ? "Let the model call MCP tools" : "Add an MCP server in Settings" },
    { key: "code", label: "Code", icon: <Code2 />, disabled: !haveServers, title: "Let the model write and run TypeScript, in a sandbox in this page" },
  ] as const;

  return (
    <div className="flex h-full min-h-0">
      <aside className={`${hidden ? "md:hidden" : "md:flex"} hidden shrink-0 flex-col gap-3 border-r pr-3 md:w-[var(--rail)]`} style={{ "--rail": `${rail.w}px` } as React.CSSProperties}>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={newChat} disabled={!active}>
            <Plus /> New chat
          </Button>
          <Button variant="outline" size="icon" title="New folder" aria-label="New folder" onClick={newFolder}>
            <FolderPlus />
          </Button>
        </div>
        <div className="relative">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input className="h-9 pl-8" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto [color-scheme:dark]">
          {!chats.length && <p className="px-1 text-xs text-muted-foreground">Your conversations will be listed here.</p>}
          <ChatTree chats={chats} folders={folders} q={q} activeId={activeId} naming={naming} dots={dots} onOpen={setActiveId} onDelete={remove} onThread={(c) => thread(c)} onMoveChat={moveChat} />
        </div>
      </aside>

      {!hidden && <Resizer width={rail.w} onChange={rail.set} onReset={rail.reset} label="Resize the chat list" />}
      <section className={`flex min-w-0 flex-1 flex-col ${hidden ? "" : "md:pl-8"}`}>
        <header className="flex items-center gap-2 border-b pb-3">
          <Button
            size="icon"
            variant="secondary"
            className="hidden size-10 self-start rounded-lg shadow-md md:inline-flex [&_svg:not([class*='size-'])]:size-5"
            aria-label={hidden ? "Show chat list" : "Hide chat list"}
            title={hidden ? "Show chat list" : "Hide chat list"}
            onClick={toggleRail}
          >
            <MessagesSquare />
          </Button>
          <NativeSelect className="h-9 w-40 md:hidden" aria-label="Conversation" value={activeId ?? ""} onChange={(e) => (e.target.value ? setActiveId(e.target.value) : newChat())}>
            <option value="">New chat</option>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </NativeSelect>
          <div className="hidden min-w-0 flex-1 overflow-hidden md:block">
            <h1 className="block! truncate text-lg font-semibold">{active?.title ?? "New chat"}</h1>
            <p className="text-xs text-muted-foreground">
              {model === "latest" ? "latest run" : model === "training" ? "run in progress" : model}
              {loadBase() ? " · base prompt" : ""}
              {st.rag ? " · search" : ""}
              {st.think ? " · reasoning" : ""}
              {st.tools ? " · tools" : ""}
              {st.code ? " · code" : ""}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {active && (
              <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => rename(active)}>
                <Pencil /> <span className="hidden lg:inline">Rename</span>
              </Button>
            )}
            <ContextMenu
              use={usageOf(msgs, active?.compacted, loadBase(), toolText, Number(st.n) || 120, active?.usage?.ratio ?? 0)}
              ctx={active?.usage?.ctx || undefined}
              when={st.compact}
              compacted={!!active?.compacted}
              canCompact={!busy && can && msgs.length > (active?.compacted?.upTo ?? 0)}
              onWhen={(v) => set({ compact: v })}
              onCompact={() => compactNow()}
              onUndo={() => active && patch(active.id, ({ compacted: _, ...c }) => c)}
            />
            <DocsButton />
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto [color-scheme:dark]">
          <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-3 py-4">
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
              const mark = active?.compacted?.upTo === i + 1 && <CompactMark c={active.compacted} />;
              const mine = m.role === "user",
                tail = i === msgs.length - 1;
              return (
                <Fragment key={m.id}>
                  <div className={`group flex gap-3 ${mine ? "justify-end" : ""}`}>
                    {!mine && <Avatar />}
                    <div className={`flex min-w-0 max-w-[85%] flex-col gap-1 ${mine ? "items-end" : "items-start"} ${m.reasoning || m.calls?.length ? "flex-1" : ""}`}>
                      {m.files?.map((a, j) => (
                        <Attachment key={j} a={a} />
                      ))}
                      {(m.reasoning || !!m.calls?.length) && (
                        <div className="flex w-full min-w-0 flex-col border-l-2 pl-2">
                          {m.reasoning && (
                            <Detail
                              preview={m.reasoning}
                              title={
                                <span className="inline-flex items-center gap-1">
                                  <Brain className="size-3" /> Reasoning
                                </span>
                              }
                            >
                              {m.reasoning}
                            </Detail>
                          )}
                          {m.calls?.map((c, j) => (
                            <Detail
                              key={j}
                              preview={c.result}
                              title={
                                <span className={`inline-flex items-center gap-1 ${c.isError ? "text-destructive" : ""}`}>
                                  <Wrench className="size-3" /> {c.tool}
                                  {c.isError && " ✕"}
                                </span>
                              }
                            >{`${c.server}.${c.tool} ${JSON.stringify(c.args)}\n${c.result}`}</Detail>
                          ))}
                        </div>
                      )}
                      {m.error ? (
                        <div className="rounded-2xl border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{m.error}</div>
                      ) : (
                        !!m.text && (
                          <div translate="no" className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${mine ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                            <Markdown text={m.text} />
                          </div>
                        )
                      )}
                      {!!m.context?.length && (
                        <Detail
                          title={
                            <span className="inline-flex items-center gap-1.5">
                              {m.context[0]!.kind === "data" ? <BookOpen className="size-3" /> : <Plug className="size-3" />}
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
                        {active && !busy && m.role === "assistant" && !!m.text && (
                          <Button size="sm" variant="ghost" className="h-7 px-2" title="Continue from here in a new thread" onClick={() => thread(active, m.id)}>
                            <GitBranch /> Thread
                          </Button>
                        )}
                        {tail && !busy && can && (
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={retry}>
                            <RotateCcw /> Retry
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                  {mark}
                </Fragment>
              );
            })}
            {busy && (
              <div className="flex items-center gap-3">
                <Avatar />
                {clean(partial) ? (
                  <div translate="no" className="min-w-0 max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 text-sm leading-relaxed">
                    <Markdown text={clean(partial)} />
                  </div>
                ) : (
                  <div className="flex items-center gap-3 rounded-2xl bg-muted px-4 py-2.5 text-sm text-muted-foreground">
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
          <div className="rounded-2xl border transition-shadow focus-within:ring-2 focus-within:ring-ring/40">
            {(!!files.length || fileErr) && (
              <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
                {files.map((a, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-full border bg-background py-0.5 pr-1 pl-3 text-xs">
                    {a.kind === "image" ? "🖼" : "🔊"} {a.name.slice(0, 24)}
                    <button aria-label="Remove" className="rounded-full p-1 hover:bg-accent" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>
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
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" className="h-8 px-2" aria-label="Chat settings" title="Chat settings">
                    <SlidersHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-72">
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <Cpu />
                      <span className="shrink-0">Model</span>
                      <span className="ml-auto max-w-32 truncate text-xs text-muted-foreground">{models.find((m) => m.value === model)?.label}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {models.map((m) => (
                        <DropdownMenuItem key={m.value} onSelect={() => set({ model: m.value })}>
                          <span className="flex-1 truncate">{m.label}</span>
                          {model === m.value && <Check className="text-primary" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <div className="my-1 h-px bg-border" />
                  {helpers.map((h) => (
                    // a toggle: the menu stays open so several can be set at once
                    <DropdownMenuItem key={h.key} disabled={h.disabled} title={h.title} onSelect={(e) => (e.preventDefault(), set({ [h.key]: !st[h.key] }))} className="items-start">
                      <span className="mt-0.5 [&_svg]:size-4">{h.icon}</span>
                      <span className="grid flex-1">
                        <span>{h.label}</span>
                        <span className="text-xs text-muted-foreground">{h.title}</span>
                      </span>
                      {st[h.key] && <Check className="mt-0.5 text-primary" />}
                    </DropdownMenuItem>
                  ))}
                  <div className="my-1 h-px bg-border" />
                  <DropdownMenuItem onSelect={() => setDlg("settings")}>
                    <SlidersHorizontal /> All chat settings…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {helpers
                .filter((h) => st[h.key])
                .map((h) => (
                  <Chip key={h.key} on icon={h.icon} onClick={() => set({ [h.key]: false })} title={`Turn off: ${h.label}${h.key === "tools" && tools.isSuccess ? ` (${nTools})` : ""}`} />
                ))}
              <Button className="ml-auto size-9 rounded-full p-0" aria-label="Send" disabled={!can || !!busy || (!draft.trim() && !files.length)} onClick={() => send()}>
                <ArrowUp />
              </Button>
            </div>
          </div>
          <p className="pt-1.5 text-center text-[11px] text-muted-foreground">Small models make mistakes and can ramble. Replies come from the model you trained.</p>
        </div>
      </section>

      <ChatSettings open={dlg === "settings"} onClose={() => setDlg(null)} st={{ ...st, model }} set={set} state={data} tools={tools.data} />
    </div>
  );
}
