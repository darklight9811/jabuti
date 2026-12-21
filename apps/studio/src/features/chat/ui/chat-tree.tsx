import { confirmAsk, promptAsk } from "@/shared/components/dialogs";
import { useRef, useState, type ReactNode } from "react";
import { ChevronRight, Folder as FolderIcon, MessageSquare, MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { RowActions } from "@/shared/components/row-actions";
import { Button } from "@/shared/ui/button";
import type { Chat, Folder } from "@/features/chat/domain/types";
import { byGroup } from "@/features/chat/helpers/groups";
import { canMove, parentOf } from "@/features/chat/helpers/tree";
import { saveFolders } from "@/features/chat/io/folders";

const MIME = "text/jabuti-node";
/** The ellipsis shows on hover; its buttons open over the row, as in the tables. */
const more = "mr-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100";
const btn = "h-7 px-2";

export interface TreeProps {
  chats: Chat[];
  folders: Folder[];
  /** a search term: matching chats are listed flat, newest first */
  q: string;
  activeId: string | null;
  naming: string | null;
  dots: ReactNode;
  onOpen: (id: string) => void;
  onDelete: (c: Chat) => void;
  onThread: (c: Chat) => void;
  onMoveChat: (id: string, to?: string) => void;
}

/** The chat list as a tree: folders hold chats and folders, a chat holds its threads. Anything can be dragged onto a folder, onto a chat (it becomes a thread of it) or onto the empty part (the top). */
export function ChatTree(p: TreeProps) {
  const { chats, folders } = p,
    nodes = [...chats, ...folders],
    dragged = useRef<string | null>(null),
    [over, setOver] = useState<string | null>(null),
    [folded, setFolded] = useState<Set<string>>(new Set()); // threads shown folded
  const isFolder = (id: string) => folders.some((f) => f.id === id);
  const flip = (id: string) => setFolded((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set(s).add(id)));
  const setFolder = (id: string, fn: (f: Folder) => Folder) => saveFolders(folders.map((f) => (f.id === id ? fn(f) : f)));

  /** A folder cannot go onto a chat, and nothing goes inside itself. */
  const accepts = (to?: string, id = dragged.current) => {
    return !!id && canMove(nodes, id, to) && (!isFolder(id) || to === undefined || isFolder(to));
  };
  const target = (to?: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!accepts(to)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(to ?? "");
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const id = dragged.current;
      dragged.current = null;
      setOver(null);
      if (!id || !accepts(to, id)) return;
      if (isFolder(id)) setFolder(id, (f) => ({ ...f, parent: to }));
      else p.onMoveChat(id, to);
    },
  });
  const source = (id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      dragged.current = id;
      e.dataTransfer.setData(MIME, id);
      e.dataTransfer.effectAllowed = "move";
    },
    onDragEnd: () => {
      dragged.current = null;
      setOver(null);
    },
  });
  const ring = (id: string) => (over === id ? "bg-primary/15 ring-1 ring-primary/60" : "");

  const kids = (parent: string) => chats.filter((c) => parentOf(nodes, c) === parent).sort((a, b) => b.at - a.at);
  const renderChat = (c: Chat, depth: number): ReactNode => {
    const threads = kids(c.id),
      open = !folded.has(c.id);
    return (
      <div key={c.id}>
        <div
          {...source(c.id)}
          {...target(c.id)}
          style={{ paddingLeft: depth * 14 }}
          className={`group flex items-center rounded-lg border-l-2 hover:bg-accent ${c.id === p.activeId ? "border-primary bg-accent" : "border-transparent"} ${ring(c.id)}`}
        >
          {threads.length ? (
            <button aria-label={open ? "Fold threads" : "Show threads"} className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={() => flip(c.id)}>
              <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
          ) : (
            <span className="w-5" />
          )}
          <button onClick={() => p.onOpen(c.id)} className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 text-left text-sm">
            <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{c.title}</span>
            {p.naming === c.id && <span className="ml-auto">{p.dots}</span>}
          </button>
          <div className={more}>
            <RowActions>
              <Button size="sm" variant="ghost" className={btn} onClick={() => p.onThread(c)}>
                <MessageSquarePlus /> New thread
              </Button>
              <Button size="sm" variant="ghost" className={`${btn} text-destructive hover:bg-destructive/15`} onClick={() => p.onDelete(c)}>
                <Trash2 /> Delete
              </Button>
            </RowActions>
          </div>
        </div>
        {open && threads.map((t) => renderChat(t, depth + 1))}
      </div>
    );
  };
  const renderFolder = (f: Folder, depth: number): ReactNode => {
    const subs = folders.filter((x) => parentOf(nodes, x) === f.id),
      inside = kids(f.id);
    return (
      <div key={f.id}>
        <div {...source(f.id)} {...target(f.id)} style={{ paddingLeft: depth * 14 }} className={`group flex items-center rounded-lg hover:bg-accent ${ring(f.id)}`}>
          <button onClick={() => setFolder(f.id, (x) => ({ ...x, closed: !x.closed }))} className="flex min-w-0 flex-1 items-center gap-1.5 py-2 text-left text-sm">
            <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${f.closed ? "" : "rotate-90"}`} />
            <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{f.name}</span>
          </button>
          <div className={more}>
            <RowActions>
              <Button
                size="sm"
                variant="ghost"
                className={btn}
                onClick={async () => {
                  const name = (await promptAsk("Rename this folder", f.name))?.trim();
                  if (name) setFolder(f.id, (x) => ({ ...x, name }));
                }}
              >
                <Pencil /> Rename
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={`${btn} text-destructive hover:bg-destructive/15`}
                onClick={async () => {
                  if (!(await confirmAsk(`Delete the folder "${f.name}"? What is inside moves up one level.`))) return;
                  inside.forEach((c) => p.onMoveChat(c.id, f.parent));
                  saveFolders(folders.filter((x) => x.id !== f.id).map((x) => (x.parent === f.id ? { ...x, parent: f.parent } : x)));
                }}
              >
                <Trash2 /> Delete
              </Button>
            </RowActions>
          </div>
        </div>
        {!f.closed && (
          <>
            {subs.map((s) => renderFolder(s, depth + 1))}
            {inside.map((c) => renderChat(c, depth + 1))}
          </>
        )}
      </div>
    );
  };

  const term = p.q.trim().toLowerCase();
  if (term) {
    const hits = chats.filter((c) => c.title.toLowerCase().includes(term)).sort((a, b) => b.at - a.at);
    return <div>{hits.map((c) => renderChat({ ...c, parent: undefined }, 0))}</div>;
  }
  const top = chats.filter((c) => !parentOf(nodes, c));
  return (
    <div className={`min-h-full rounded-lg space-y-4 ${over === "" ? "ring-1 ring-primary/40" : ""}`} {...target(undefined)}>
      {!!folders.length && <div>{folders.filter((f) => !parentOf(nodes, f)).map((f) => renderFolder(f, 0))}</div>}
      {byGroup(top).map(([g, list]) => (
        <div key={g}>
          <h3 className="mb-1 px-2 text-[11px] font-medium tracking-widest text-muted-foreground uppercase">{g}</h3>
          {list.map((c) => renderChat(c, 0))}
        </div>
      ))}
    </div>
  );
}
