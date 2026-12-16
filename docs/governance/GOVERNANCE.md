# Jabuti governance charter
> **DRAFT: pending legal and community review. Not legal advice.**

## Mission
A Brazilian, bilingual (PT-BR + English) open flagship model, trained by a decentralised network of contributors, with every release traceable and every critical decision signed.

## Roles
| role | what they do | earned by | lost by |
|---|---|---|---|
| root / maintainer | signs releases, votes on proposals, runs the small root server | invitation by a quorum vote of existing roots | resignation, quorum removal, emergency revoke (#42) |
| contributor | donates compute, data, review or evals | accepting contributor terms, identity (#40) | revoke (reputation/appeal process) |
| receiver | downloads official checkpoints | none | none |
| reviewer / red-teamer | reviews cards, annotations, safety findings | granted by roots; sensitive access is need-to-know | revoked by roots |

## Decisions
1. Discuss in a proposal (RFC, `src/charter`: `Proposals`). Everything is in the signed, hash-chained audit log.
2. Consensus is the goal. If it is not reached by the close date (default 14 days) the proposal is voted by the roots, each vote signed.
3. Thresholds of **eligible** (non-recused) roots: simple majority (strictly more than half) for model/other changes; 2/3 for data policy, licence, roots and quorum; **3/4 for amending this charter**. A proposal is rejected as soon as its threshold becomes unreachable.
4. Critical actions in the running network (publish, add/remove root, quorum change) additionally need the k-of-n signatures of the quorum (#42).

## Conflicts of interest
Anyone with a financial, employment or personal interest in a proposal declares it when it is opened and is recused (cannot vote); the tool enforces it.

## Code of conduct and enforcement
Be respectful; no harassment, no doxxing, no malicious updates. Reports go to the conduct contact; sanctions are warnings → suspension → revoke, all recorded and appealable (#55). A maintainer cannot judge a case they are involved in.

## Amending the charter
A `charter` proposal, 3/4 approval, 14 days minimum discussion, published with the new version hash.
