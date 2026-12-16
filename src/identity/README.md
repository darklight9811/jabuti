# identity
Every node is an Ed25519 key; node id = first 32 hex of sha256(public key). Nothing else is trusted.

- **Registry**: nodes (role, sponsor chain), invites, sessions, replay memory, rate limit, audit log. `studio --auth` persists it in `<data>/identity/state.json`; the studio's own key (`identity/key.json`, mode 0600 where the OS supports it) is the first root.
- **Login** (humans and CLI): `challenge()` -> nonce, node signs it, `login()` returns a 1h session token (nonce is single use, 60 s). `bun src/cli.ts login --key <file>` prints one; the studio asks for it when the API answers 401. No passwords. ponytail: passkey/OIDC for humans is a mapping onto this (a human account owns one or more node keys) and is not built.
- **Signed pushes**: `signedLink(link, key)` signs (node, step, payload hash, nonce, timestamp) into `stats`, which HTTP and WebSocket already carry, so `Link` is unchanged. `guardNode(node, registry)` verifies before the coordinator/aggregator sees the push and pins each worker id to its first signer. Stale (>60 s skew), replayed, tampered, unknown, revoked or flooding (600/min) senders are rejected and logged.
- **Invites**: `invite(sponsor, role, {ttl, uses})` returns a token (only its hash is stored); the invitee proves key possession by signing it (`cli join --invite`). Single use by default, expiring, bound to role and sponsor; a revoked sponsor's open invites die.
- **Revocation**: kills sessions, rejects further messages, returns the count of its recent signed updates for review.
- **Audit**: hash-chained `AuditLog` of joins, invites, logins, revocations, rejections; `verifyAudit` detects edits and deletions (and truncation when you keep the head hash). Same shape as the contribution ledger, so entries can be folded into it.
- **Secure defaults**: the studio binds 127.0.0.1 unless `--auth` (or an explicit host) is given; with auth, every `/api` route except challenge/login/join needs a session. Use TLS (a reverse proxy such as Caddy or nginx with a certificate) for anything leaving localhost: tokens and payloads are otherwise readable on the wire.

## Threat model
| threat | handled by | left over |
|---|---|---|
| Sybil (many fake nodes) | joining needs an invite from an active node; sponsor chain recorded; revoking a sponsor stops its open invites | a sponsor can still spawn nodes up to its invite limits; shared-risk rules and reputation are separate issues |
| key theft | revoke, sessions die with it | stolen key works until revoked; rotation/recovery is the follow-up issue |
| replay | nonce + timestamp window, nonces remembered for 2x the window | memory is in-process; a restart forgets nonces (still bounded by the 60 s timestamp window) |
| malicious sponsor | sponsor chain and audit show who vouched for whom | accountability rules are a follow-up |
| unauthenticated join | `join` is synchronous in `Node`, so a stranger can hold a shard slot | their pushes never reach a round; make join async to close this |
| audit tail truncation | pin the head hash externally | not anchored by default |

## Roles, topology and permissions (issue 41)
| role (level) | can | cannot |
|---|---|---|
| root (100) | everything in the table below | grant its own level (needs the multi-root quorum issue) |
| contributor (50) | push updates, contribute data, aggregate for children, invite receivers (and contributors only if `contributorsMaySponsor`, and never at or above its own level), pull checkpoints, run inference, view its own branch | publish checkpoints, change jobs/policy, revoke, re-parent, see other branches |
| receiver (10) | pull checkpoints, run inference, report metrics | push, invite, aggregate |

- `can(actor, action, policy, ctx)` in `roles.ts` is the single deny-by-default check. The guard on pushes (`guardNode`), the studio API gate (`actionFor(method, path)`; every unlisted write needs root) and invites all use it. Revoked and unknown roles get nothing; a frozen node can only pull and infer.
- **Tree**: every admitted node has a `parent` (its sponsor at first). `reparent` moves a subtree (root only; refuses cycles, receivers as parents, depth and child limits). Revoking a node either re-attaches its children to its parent or freezes them until a root re-parents them (`policy.onRevoke`).
- **Quotas** per role (children, update bytes, pushes/min) are enforced on push and on invites. **Policy** (`contributorsMaySponsor`, `maxDepth`, `onRevoke`, quotas) is editable in the studio (root) and audited.
- **Studio**: tree with role/status, move/revoke buttons, policy editor, branch-scoped view for contributors, invite role picker. Same checks as the API: the UI only calls the API.
- **Receiver mode** is `bun src/cli.ts infer --url <coordinator>`: read-only, follows the latest weights, serves inference; it never signs pushes, and a receiver key that tries gets "may not push updates".
- Reputation-based promotion/demotion and aggregator behaviour for contributors with children are in the trust and distribution-only-root issues; the hooks are `role` on `NodeRec` and `Registry.policy`.
