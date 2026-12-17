# Responsible disclosure, incidents and forks
> **DRAFT: pending legal and community review. Not legal advice.**

**Contact**: a security address published with the project (open question: set up before launch). Acknowledge in 3 days, fix or mitigate by severity: critical 7 days, high 30, others next release. Credit reporters unless they opt out.

**Severities**: critical (key compromise, malicious update accepted, private data leaked), high (poisoned data reaching training, auth bypass), medium, low.

**Playbook** (roles: incident lead = any root, comms, scribe): 1) contain (freeze orchestrators, revoke keys, emergency yank), 2) assess, 3) fix, 4) notify affected contributors, 5) post-mortem in the transparency report. Key compromise follows the recovery procedure of #42 (recovery key, time lock, quorum).

**Forks**: anyone may fork under the licences. A fork runs its own root set; it must not reuse the official signature, the official release channel or the name "Jabuti" without saying it is a fork. Receivers only trust roots they pin, so a fork cannot impersonate the network.

**Sustainability** (open questions for the maintainers): hosting for the small root is estimated in `src/root/README.md`; who pays, whether to raise funds, and which legal entity or fiscal sponsor holds them is undecided. Compensation of reviewers is out of scope for v1 and recorded here as a decision to revisit; reviewers of harmful content get opt-out without penalty and rotation limits.
