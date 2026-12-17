/** Ordered privilege levels. A node may only grant roles strictly below its own. */
export const LEVEL: Record<string, number> = { root: 100, contributor: 50, receiver: 10 };

export interface Quota { /** most direct children */ maxChildren: number; /** largest accepted push (bytes) */ maxUpdateBytes: number; /** pushes per minute */ ratePerMin: number }
export interface RolePolicy {
  /** may contributors sponsor sub-contributors (otherwise only receivers) */ contributorsMaySponsor: boolean;
  /** tree depth below the root (root = 0) */ maxDepth: number;
  /** what happens to children of a revoked node: attach to its parent, or freeze until a root re-parents them */ onRevoke: "reparent" | "freeze";
  quotas: Record<string, Quota>;
}
export const defaultRolePolicy: RolePolicy = {
  contributorsMaySponsor: false, maxDepth: 4, onRevoke: "reparent",
  quotas: {
    root: { maxChildren: 1000, maxUpdateBytes: 2 ** 30, ratePerMin: 6000 },
    contributor: { maxChildren: 32, maxUpdateBytes: 2 ** 28, ratePerMin: 600 },
    receiver: { maxChildren: 0, maxUpdateBytes: 0, ratePerMin: 60 },
  },
};

export type Action =
  | "job.create" | "mixture.edit" | "checkpoint.publish" | "node.revoke" | "node.reparent" | "policy.set" | "network.view.all" | "network.view.branch"
  | "orchestrate" | "update.push" | "data.contribute" | "aggregate" | "invite.receiver" | "invite.contributor" | "invite.root" | "checkpoint.pull" | "inference.run" | "metrics.report" | "metrics.read";

const RECEIVER: Action[] = ["checkpoint.pull", "inference.run", "metrics.report"];
const CONTRIBUTOR: Action[] = [...RECEIVER, "update.push", "data.contribute", "aggregate", "invite.receiver", "network.view.branch", "metrics.read"];
const ROOT: Action[] = [...CONTRIBUTOR, "orchestrate", "job.create", "mixture.edit", "checkpoint.publish", "node.revoke", "node.reparent", "policy.set", "network.view.all", "invite.contributor", "invite.root"];
const BASE: Record<string, Action[]> = { root: ROOT, contributor: CONTRIBUTOR, receiver: RECEIVER };

export interface Actor { id: string; role: string; frozen?: boolean; revoked?: number; /** granted capabilities beyond the role, e.g. "orchestrate" (run a Coordinator/aggregator for a subtree), "relay" */ caps?: string[] }

/** The one permission function: deny by default. `inBranch` tells whether the resource node lies under the actor (for branch-scoped actions). Level rules for granting apply on top of the matrix. */
export const can = (actor: Actor | undefined, action: Action, p: RolePolicy = defaultRolePolicy, ctx: { target?: string; inBranch?: boolean; grantRole?: string } = {}): boolean => {
  if (!actor || actor.revoked || !(actor.role in BASE)) return false;
  if (actor.frozen && action !== "checkpoint.pull" && action !== "inference.run") return false; // orphaned by a revocation until re-parented
  const allowed = BASE[actor.role]!.includes(action) || (action === "orchestrate" && actor.role === "contributor" && !!actor.caps?.includes("orchestrate"));
  if (!allowed) return false;
  if (action === "invite.contributor" && actor.role !== "root" && !p.contributorsMaySponsor) return false;
  if (action.startsWith("invite.") && ctx.grantRole !== undefined && !((LEVEL[ctx.grantRole] ?? Infinity) < (LEVEL[actor.role] ?? 0))) return false; // strictly below own level
  if (action === "network.view.branch" && ctx.target !== undefined) return !!ctx.inBranch;
  return true;
};

/** Which action a studio API call needs. null = public (login) or read-only. Anything unlisted that writes needs root-level job.create (deny by default). */
export const actionFor = (method: string, path: string): Action | "invite" | null => {
  if (method === "GET") return null;
  if (/^\/api\/auth\/(challenge|login|join|emergency)$/.test(path)) return null;
  if (/^\/api\/auth\/(rotate|recovery)$/.test(path)) return null; // any node, about itself (the signatures authorise it)
  if (/^\/api\/auth\/(propose|vote)$/.test(path)) return "policy.set"; // roots only
  if (path === "/api/auth/invite") return "invite";
  if (path === "/api/auth/revoke") return "node.revoke";
  if (path === "/api/auth/reparent") return "node.reparent";
  if (path === "/api/auth/policy") return "policy.set";
  if (/^\/api\/auth\/(grant|ungrant)$/.test(path)) return "node.reparent"; // root-only: capabilities change who may aggregate
  if (path === "/api/release/advance") return "checkpoint.publish";
  if (path === "/api/sponsor/simulate" || path === "/api/sponsor/commitment" || path === "/api/abuse/analyze" || path === "/api/drills/run" || /^\/api\/onboarding\//.test(path)) return null; // pure what-ifs on events the caller supplies // pure what-if on the policy
  if (/^\/api\/(root|reputation)\//.test(path)) return "policy.set"; // evidence is written by roots/verifiers, never by the node it is about
  if (/^\/api\/(generate|safety\/try|ann\/pair)/.test(path)) return "inference.run";
  if (path === "/api/evals/rate") return "metrics.report";
  if (/^\/api\/ann\/(instruction|pref|redteam|review)/.test(path)) return "data.contribute";
  if (/^\/api\/gov\/policy/.test(path)) return "policy.set";
  return "job.create";
};
