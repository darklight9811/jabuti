import type { Joined, Link } from "../domain/protocol.ts";

/** Try `links` in order (nearest abstractor first, then a sibling or an ancestor). When the current one fails a push, re-join the next, remap the worker id, and retry that push there.
 *  ponytail: the retried push carries the same step; strategies that need the exact round (sync) may drop it and the worker simply continues from the new parent's weights. */
export const failoverLink = (links: Link[]): Link => {
  let i = 0, key: string | undefined;
  const alias = new Map<string, string>(); // id the worker knows -> id on the current link
  return {
    async join(k) {
      key = k;
      for (;; i++) {
        try { return await links[i]!.join(k); } catch (e) { if (i + 1 >= links.length) throw e; }
      }
    },
    async push(worker, step, loss, p, stats) {
      for (;;) {
        try { return await links[i]!.push(alias.get(worker) ?? worker, step, loss, p, stats); }
        catch (e) {
          if (i + 1 >= links.length) throw e;
          links[i]!.close?.();
          let j: Joined | undefined;
          while (!j && ++i < links.length) { try { j = await links[i]!.join(key); } catch { /* try the next one */ } }
          if (!j) throw e;
          alias.set(worker, j.worker);
        }
      }
    },
    close: () => links[i]?.close?.(),
  };
};
