# Release process
> **DRAFT: pending legal and community review. Not legal advice.**

Pipeline (`src/root/publication.ts`, gates in `src/charter`):
candidate → automatic evals (PT-BR, English, code, culture #37, safety #38) → regression gates (`evals-gate`) → human review checklist → quorum signature → signed manifest published.

| type | gates | approvals | label |
|---|---|---|---|
| nightly | none | none | "experimental, no guarantees", never served as official |
| stable | evals, safety, culture, regression + model card without gaps + licence check | k roots (quorum) | semver |
| emergency | skipped to fix a live problem | 1 root, post-hoc review within 7 days | semver patch |

`releaseBlockers(record, k)` returns the list of reasons a signature is refused; the root does not sign while it is non-empty.

**Versioning**: model `MAJOR.MINOR.PATCH`; MAJOR = tokenizer or architecture change (incompatible checkpoints and adapters), MINOR = new training, PATCH = fix. Each release records tokenizer hash, context length and adapter base hash.

**Yank / rollback**: a root-signed `YankNotice` (quorum, or one root in an emergency with review). Receivers verify it against the trusted roots and fall back to the newest non-yanked published version (`resolveVersion`). The reason is in the audit log.

**Model card and datasheet**: generated per release (issue 51); no card, no stable release.
