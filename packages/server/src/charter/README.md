# charter
Tooling behind `docs/governance/` (every doc there is a DRAFT pending legal and community review).
- `checkLicences`: licence compatibility findings (ok / warn / block) for a model release from its inputs.
- `releaseBlockers`: what stops a release (gates, model card gaps, licence check).
- `DataRights`: access/correct/delete/takedown queue with SLA, hashed subject, affected mixtures and checkpoints; `counts()` for an anonymous report.
Studio: `POST /api/charter/licences`, `POST /api/charter/release-check`. Voting, signed yank notices and the audit log are gone: every node is trusted.
