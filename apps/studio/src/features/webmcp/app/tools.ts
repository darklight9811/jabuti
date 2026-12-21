import { Msg, Chat } from "@/features/chat/domain/types";
import { loadBase, saveBase } from "@/features/chat/io/settings";
import { chatStore } from "@/features/chat/io/store";
import { clean, partsOf } from "@/features/chat/helpers/prompt";
import { annotatorName } from "@/features/settings/io/annotator";
import { s, e, Tool } from "@/features/webmcp/domain/types";
import { send } from "@/features/webmcp/io/server";

export const PAGES = [
  "/",
  "/chat",
  "/entries",
  "/datasets",
  "/mixtures",
  "/models",
  "/generate",
  "/training",
  "/annotation",
  "/evals",
  "/performance",
  "/settings",
  "/tokenizers",
  "/network",
  "/onboarding",
];
/** The tools only the browser can do: show a page, the settings kept in this browser, the chat. Everything else is an MCP tool of the model server (`/mcp`), which the WebMCP bridge in register.ts offers too. */
export const TOOLS: Tool[] = [
  {
    name: "studio_navigate",
    description: "Show a page of the studio to the user.",
    props: { page: e("Which page", PAGES) },
    required: ["page"],
    read: true,
    run: ({ page }, nav) => {
      nav(page);
      return `Showing ${page}`;
    },
  },
  {
    name: "studio_settings",
    description: "The studio settings kept in this browser: the model server URL, the annotator name and whether a chat base prompt is set.",
    read: true,
    run: () => ({ serverUrl: localStorage.getItem("jabuti-url"), annotator: annotatorName(), basePromptSet: !!loadBase() }),
  },
  {
    name: "set_annotator_name",
    description: "Set the name used on annotations.",
    props: { name: s("Name") },
    required: ["name"],
    run: ({ name }) => (localStorage.setItem("jabuti-who", String(name).trim()), "saved"),
  },
  {
    name: "chat_ask",
    description: "Send a message in a new chat and return the model's reply. The chat is saved in the history, with the base prompt applied when one is set.",
    props: { message: s("Message"), model: s("latest, run:<name>, base:<name> or adapter:<name>") },
    required: ["message"],
    run: async ({ message, model }) => {
      const user: Msg = { id: crypto.randomUUID(), role: "user", text: String(message), at: Date.now() };
      const r = (await send("POST", "generate", { model: model ?? "latest", parts: partsOf([user], "", "### Resposta:\n", loadBase()), n: 120, temperature: 0.7 })) as { text: string };
      const reply: Msg = { id: crypto.randomUUID(), role: "assistant", text: clean(r.text), at: Date.now() };
      const chat: Chat = { id: crypto.randomUUID(), title: String(message).slice(0, 40), at: Date.now(), msgs: [user, reply] };
      await chatStore.put(chat);
      return reply.text;
    },
  },
  {
    name: "chat_history",
    description: "Saved chats (titles, ids, time). Pass id to read one conversation in full.",
    props: { id: s("Chat id, optional") },
    read: true,
    run: async ({ id }) => {
      const all = await chatStore.all();
      return id
        ? (all.find((c) => c.id === id)?.msgs.map((m) => ({ role: m.role, text: m.text })) ?? "no such chat")
        : all.sort((x, y) => y.at - x.at).map((c) => ({ id: c.id, title: c.title, at: new Date(c.at).toISOString(), messages: c.msgs.length }));
    },
  },
  { name: "get_base_prompt", description: "The chat base prompt (the model's personality and way of speaking).", read: true, run: () => loadBase() || "(none)" },
  { name: "set_base_prompt", description: "Set the chat base prompt. Empty removes it.", props: { text: s("Base prompt") }, required: ["text"], run: ({ text }) => (saveBase(String(text)), "saved") },
];
