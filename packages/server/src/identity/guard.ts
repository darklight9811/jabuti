import type { Link, Node, WorkerStats } from "../distributed/protocol.ts";
import { can } from "./roles.ts";
import { signMessage, type Registry, type Signed } from "./registry.ts";
import type { Identity } from "../governance/index.ts";

const AUTH = "__auth";

/** Client: same `Link`, but every push carries a signature over (node, step, payload hash, nonce, timestamp) inside `stats`, which both HTTP and WebSocket already carry. */
export const signedLink = (link: Link, id: Identity, node?: string): Link => ({
  join: (key) => link.join(key),
  push: async (worker, step, loss, payload, stats) => link.push(worker, step, loss, payload, { ...stats, [AUTH]: await signMessage(id, step, payload.bytes, node) } as unknown as WorkerStats),
  close: link.close?.bind(link),
});

/** Server: wrap any `Node` (coordinator or aggregator) so only registered, unrevoked identities can push. A worker id is pinned to the first node that signs for it.
 *  ponytail: join is synchronous in `Node`, so joining is open and only pushes are authenticated: strangers can hold a shard slot but can never contribute to a round. */
export const guardNode = (inner: Node, reg: Registry): Node => {
  const owner = new Map<string, string>();
  return {
    join: (key) => inner.join(key),
    update: () => inner.update(),
    async push(worker, step, loss, payload, stats) {
      const auth = (stats as unknown as Record<string, Signed> | undefined)?.[AUTH];
      if (!auth) { reg.audit.append("rejected", { reason: "unsigned push", worker }); throw new Error("unsigned push"); }
      const n = await reg.check(auth, payload.bytes);
      const deny = (r: string) => { reg.audit.append("rejected", { reason: r }, n.id); throw new Error(r); };
      if (!can(n, "update.push", reg.policy)) deny(`${n.role}${n.frozen ? " (frozen)" : ""} may not push updates`);
      if (payload.bytes.length > (reg.policy.quotas[n.role]?.maxUpdateBytes ?? 0)) deny("update larger than the role's quota");
      if (auth.step !== step) { reg.audit.append("rejected", { reason: "signed step differs from pushed step" }, n.id); throw new Error("signed step differs from pushed step"); }
      const prev = owner.get(worker);
      if (prev && prev !== n.id) { reg.audit.append("rejected", { reason: "worker id belongs to another node", worker }, n.id); throw new Error("worker id belongs to another node"); }
      owner.set(worker, n.id);
      const { [AUTH]: _a, ...rest } = stats as unknown as Record<string, unknown>;
      return inner.push(worker, step, loss, payload, rest as WorkerStats);
    },
  };
};
