# charter
Tooling behind `docs/governance/` (every doc there is a DRAFT pending legal and community review).
- `Proposals`: RFC-style proposals, signed votes, recusal, thresholds by kind (majority / 2/3 / 3/4), early rejection, expiry; all in the audit log.
- `checkLicences`: licence compatibility findings (ok / warn / block) for a model release from its inputs.
- `releaseBlockers`: what stops a signature (gates, quorum approvals, model card gaps, licence check).
- `signYank` / `verifyYank` / `resolveVersion`: root-signed yank notices and receiver fallback.
- `DataRights`: access/correct/delete/takedown queue with SLA, hashed subject, affected mixtures and checkpoints; `transparencyReport` from the audit log.
Studio: `POST /api/charter/licences`, `POST /api/charter/release-check`. Not built: the full governance tab (proposal inbox UI), incident log UI.
