# Invite abuse response playbook / Plano de resposta a abuso de convites
> **DRAFT: pending legal and community review.** Privacy and legal sections need a lawyer (LGPD). / **RASCUNHO: aguardando revisão jurídica e da comunidade.**

Tooling: `src/identity/abuse/cases.ts` (`Cases`), flags from `src/identity/abuse` (#61), appeals `src/appeals` (#55), quorum `src/identity/quorum.ts` (#42).

## 1. Roles and RACI / Papéis
| activity | responder | reviewer | root | sponsor |
|---|---|---|---|---|
| triage and own a case | R/A | I | I | - |
| contain (friction, capacity, freeze) | R | I | A | notified |
| decide a sanction (four-eyes) | R (proposes) | A (approves, independent) | A (approves) | heard |
| escalate beyond the guideline / safe mode | R | C | A (quorum, 2 roots) | - |
| notify sponsor and invitees | R | C | I | receives |
| post-incident review | R | C | A | C |
Anyone related to the subject (sponsor chain, invitee, collaborator) is **conflicted** and cannot own, review or read raw signals for that case; the tool enforces it. Deny by default.

## 2. Severity and timers / Severidade
| sev | meaning | acknowledge | contain | decide |
|---|---|---|---|---|
| S1 | single suspicious invite or node | 24 h | 72 h | 7 d |
| S2 | sponsor-level pattern | 8 h | 24 h | 3 d |
| S3 | Sybil cluster, ring, key misuse | 1 h | 4 h | 24 h |
| S4 | network-wide flood or compromise | 15 min | 1 h | 4 h |
Timers are draft numbers; `SLA` in `cases.ts`, tuned by drills (#63). Breaches are listed by `breaches()` and in the metrics view.

## 3. Lifecycle / Ciclo de vida
new -> acknowledged (owner) -> contained -> decided (four-eyes, signed, evidence hashes) -> closed (post-incident review note required). Every step is in the hash-chained audit log. Containment actions expire and de-escalate by themselves (`respond` in #61).

## 4. Sanction guideline (max action without escalation)
| rule | max action | independent approvals |
|---|---|---|
| leaked | friction | 1 |
| burst, insideTreeCredit, probationEvasion | capacity | 1 |
| ring | verify | 2 |
| sybilCluster | contain | 2 |
| impersonation | capacity | 2 |
Anything beyond (permanent measures, revoking a node) goes to roles/quorum (#41/#42). Automation never bans permanently. All sanctions are appealable (#55).

## 5. Runbooks (each: confirm, contain, communicate, recover, learn)
- **Mass minting / Sybil cluster**: confirm device/activity/ring signals; pause the sponsor's invites and the cluster's relay/aggregate/credit (contain); notify the sponsor with the notice template; honest members get re-parented with standing (sponsorship README); recover credit held, not deleted.
- **Slow drip**: long-window rule fired; ask the sponsor for context (trusted channel), apply capacity cut; no sanction on a single signal.
- **Leaked invites**: rotate the invite batch, friction on accepted ones, **do not punish the sponsor**.
- **Vouching ring / credit farming**: hold credit, verification rate up for the cluster, capacity cut for ring members.
- **Sponsor key compromise**: emergency revoke via #42, void invites created in the window, notify invitees, rotate key, re-issue.
- **Probation evasion**: rotate the task pool, re-run affected tasks, flag copies.
- **Open-queue flood**: rate limits and proof-of-work, admit legitimate applicants within the stated delay.
- **Griefing / false-report flood**: protect the sponsor (bounded shared risk, discount reports), review the reporters if coordinated.
- **Declared-batch false positive**: clear within the target, send the apology template, add a baseline for that community type.
- **S4 network flood**: quorum safe mode (two roots), auto-expires (max 12 h), exit checks: rate normal for 1 h, no pending S3.

## 6. Templates and i18n
`render("notice" | "apology" | "closure", "en" | "pt", vars)`: same placeholders in both languages (tested); missing values stay visible.

## 7. Responder guide
Read the flag evidence, not the person. Prefer the least action that stops harm. Ask for context before sanctions below S3. Write the reason in the decision (it is shown to the sponsor and in appeals). Never open raw signals without a grant (60 minutes by default, logged). When in doubt, escalate rather than act alone. Your own relationship to the subject? Declare it and hand over.

## 8. Privacy and retention (draft)
Network and device signals are hashed or coarse, kept 30 days, readable only through a time-limited grant; case records keep evidence hashes, not raw signals; deletion requests follow `docs/governance/DATA_RIGHTS.md`.

## 9. Post-incident review template
What happened (timeline in virtual or real time) / detection and response vs timers / what worked / what failed / false positives and who was affected / rule or policy changes proposed / drill to add or update (#63) / follow-up issues.

## 10. Worked example (from a simulated drill)
Sponsor S's 40 invites accepted in 10 minutes from 3 devices, all inactive. `sybilCluster` + `burst` flags -> S3 case opened (t0). Responder acknowledged at t0+20 min, froze the cluster's relay and credit at +45 min (contain target 4 h met). Reviewer and root approved "contain" (two independent approvals, signed). The sponsor got the notice, confirmed they had shared a link in a group chat (leaked invites runbook), 12 honest invitees were released from the freeze at +6 h, the rest stayed in probation with friction; case closed with the note "add a flag for invite acceptance within seconds of creation". One honest node was frozen for 5 hours (collateral damage recorded for the drill score).

## Not done in this PR
Studio case screens, metrics dashboard, and the automated drills (a)-(f) of the acceptance list (the drill runner is issue #63; this PR delivers the tooling and the documents they will exercise).
