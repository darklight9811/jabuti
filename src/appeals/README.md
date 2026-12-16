# appeals
Fair, fast, visible contesting of sanctions (reputation drops, throttles, capability loss, suspension, revocation, relay bans, rejected data, quorum removals). Plain draft process; legal/governance review per `docs/governance/`.

- **Sanction record** (`sanction`, `verifySanction`): signed by the root; id, node, effect, rule + ruleset version, evidence hashes, severity, interim flag, appeal deadline (14 days), who/what decided, explanation in PT-BR and English.
- **Appeal** (`fileAppeal`): signed by the node or its sponsor, category (network fault, scoring error, false accusation, compromised key, misunderstood rules, mitigating circumstances, other), text, counter-evidence hashes (diagnostics bundle, connectivity results).
- **Triage** (`Hooks.recompute`): deterministic re-run of the original decision with the counter-evidence; if the rule no longer fires the case is fast-tracked to overturn. Reputation (#54) and abuse rules (#61) are pure functions of the ledger, so this is a function call.
- **Independent panel** (`assign`): drawn deterministically from eligible reviewers, excluding deciders, the node, the appellant and anyone related to the case (`Hooks.related`: sponsor chain, collaborators); refuses if too few independent reviewers exist. Majority of 3 decides: upheld / reduced / overturned.
- **Protecting the network**: severe/interim sanctions stay in force during review; minor ones are suspended while the appeal is open; safety actions are never delayed by an appeal.
- **Remedy** (`Hooks.restore`): restores score, capabilities and measurable credit; every step is in the hash-chained audit log. SLA by severity, `overdue()` feeds the transparency report; `stats()` counts outcomes without naming nodes.
- **Anti-abuse**: one open appeal per sanction, a cooldown (30 days) after 3 rejected appeals, nothing else is free: appeals cost reviewer time, so the filing deadline and the cooldown are the limits.

Not built: studio flows (notice, file, status, reviewer queue) and a live wiring of `restore` into the reputation ledger and registry; both are thin calls on these functions.
