# abuse (ruleset `abuse/1`)
Invite and admission abuse detection. `analyze(events, rules, now, ctx)` is a pure, order-independent function of the recorded events and a versioned ruleset, so an appeal can reproduce a decision. `respond` turns flags into graduated, expiring, signed actions.

## Signals and privacy
Events: invite create/accept/fail, onboarding tasks, credit, activity, misbehaviour, reports, open-queue requests, declared batches. Network and device signals arrive **already hashed/coarse** (`net` bucket, salted short-lived `fp`): the rules never see addresses, they are not shown to peers, retain them days not months (delete after the longest rule window, 30 days), and every rule except the network-based ones works without them (degraded mode: burst, ring, credit, task, vouch, report rules). Shared networks (universities, households, CGNAT) are passed in `ctx.sharedNets` and are never a Sybil signal by themselves.

## Ruleset
| id | rationale | inputs | sev | default response | false-positive note |
|---|---|---|---|---|---|
| burst | link spraying / mass minting | invite creates per hour vs capacity | 2 | capacity | declared + approved batch suppresses it |
| lowConversion | scraped/sprayed invites | created vs accepted | 1 | observe/friction | batch invites exempt |
| leaked | traded or leaked codes | one code accepted from >=3 networks; many failed guesses | 2 | friction | roaming users: needs 3 nets |
| sybilCluster | many identities, few devices, no real activity | accepts per sponsor, device signal share or few distinct devices, activity | 3 | contain | shared network with distinct devices, declared batch, or active members is silent |
| ring | cyclic sponsoring | accept graph cycles | 2 | verify | a family inviting each other once: severity gated by other rules |
| insideTreeCredit | credit farming | share of credit from own sponsor tree | 2 | capacity | small trees: needs 10 credits |
| throwaway | minimum then dormant | dormancy of invitees | 1 | **shadow** | needs baselines before enforcing |
| probationEvasion | spoofed/copied known-answer tasks | answer hashes, solve time | 2 | verify | identical answers only count for 3+ nodes |
| impersonation | vouch text reuse | vouch note across invites/sponsors | 2 | friction | one sponsor reusing their own text scores low |
| queueFlood | open-queue spam | requests per device signal | 1 | friction | many people, one request each: silent |
| griefing | invitee harms its sponsor right after joining | misbehaviour within 48h, no history | 0 | **protect** sponsor | adds no risk to the sponsor |
| targeted | false report flood on one tree | reports vs distinct reporters | 0 | **protect** | many independent reporters are taken seriously |
Thresholds are `defaultRules[...].p`, adjustable, with `shadow: true` to evaluate silently first (logged as `abuse-shadow`, never enforced).

## Scoring and responses
Risk per subject = noisy-or of rule weight x confidence. Ladder: observe (0.15) -> friction -> capacity -> verify -> contain (0.8) -> escalate (0.92: opens a case for roles/quorum; automation never bans). Each action expires (7 to 30 days) so de-escalation is automatic without new evidence, carries rule ids and evidence hashes, is signed by the root key and logged. Sponsors see the rule, what changed and how to resolve it (declare a batch, give context, release suspicious invitees) and can appeal (#55).

## Threat model of evasion (residual risks)
Slow drip (one invite a day) is caught when the fifth same-device, inactive invite lands; distributed networks and residential proxies defeat the device-signal rules (the activity, credit, task and ring rules do not depend on them); human farms doing real but low-value work look honest: bounded by probation, ceilings and credit caps (#56), not by detection; an attacker can learn thresholds from notices, so publish the rules, rotate exact numbers in policy, keep some rules in shadow. Fairness: monitor flag rates per region and network type (not automated here: the transparency report #50 is the place), and keep the open request path.

## Cost
Whole-ruleset analysis over a ~1,000-event fixture runs in a few ms (test asserts <1 s); graph rules (rings) are batch jobs for delegated nodes, not the root-lite hot path.

Studio: `POST /api/abuse/analyze` (events + optional rules -> flags and actions), `POST /api/abuse/declare-batch` is just an event in the same stream. Not built: sponsor notice screens, triage queue UI, rule editor.
