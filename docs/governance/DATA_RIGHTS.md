# Data rights procedure (LGPD)
> **DRAFT: pending legal and community review. Not legal advice.**

Requests: access, correct, delete (and copyright takedown). Flow (`DataRights` in `src/charter`):
1. **Receive**: the request is logged with a hashed subject (the queue holds no personal identifiers) and a due date of **15 days** (assumption from LGPD art. 19, confirm with counsel).
2. **Assess**: the affected sources → mixtures that use them → checkpoints trained on those mixtures are listed.
3. **Act**: samples removed from datasets and manifests; mixtures re-generated; affected adapters removed and retrained; affected full checkpoints are excluded from the next retrain and carry a documented limitation (targeted unlearning is research-grade and is not promised).
4. **Close** with a note; everything is in the audit log; counts appear in the transparency report.
- **Copyright takedown**: same queue, plus a counter-notice path (the contributor can contest; roots decide by vote if disputed).
- **Retention**: raw contributions and logs 12 months after the last release that used them; reviewer annotations until the benchmark is retired; red-team data stays access-restricted and is never exported.
