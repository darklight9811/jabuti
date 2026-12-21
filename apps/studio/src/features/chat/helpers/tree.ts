/** Anything the chat list can hold: a chat, a thread of a chat, a folder. `parent` is the id of the chat or folder it sits under. */
export type Node = { id: string; parent?: string };

/** Whether `id` is `ancestor` or sits somewhere under it. */
export const under = (nodes: Node[], id: string | undefined, ancestor: string) => {
  const by = new Map(nodes.map((n) => [n.id, n]));
  for (let at = id, i = 0; at && i < 1000; at = by.get(at)?.parent, i++) if (at === ancestor) return true;
  return false;
};
/** Moving a node under `to` (nothing = the top) must not put it inside itself. */
export const canMove = (nodes: Node[], id: string, to?: string) => !under(nodes, to, id);
/** The parent to use for a node whose parent is gone: the top. */
export const parentOf = (nodes: Node[], n: Node) => (n.parent && nodes.some((x) => x.id === n.parent) ? n.parent : undefined);
