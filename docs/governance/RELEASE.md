# Release process
> **DRAFT: pending legal and community review. Not legal advice.**

Pipeline (gates in `packages/server/src/features/charter`):
candidate → automatic evals (PT-BR, English, code, culture, safety) → regression gates → model card → licence check → published.

| type | gates | label |
|---|---|---|
| nightly | none | "experimental, no guarantees" |
| stable | evals, safety, culture, regression + model card without gaps + licence check | semver |
| emergency | skipped to fix a live problem | semver patch |

`releaseBlockers(record)` returns the reasons a release is refused; publish only when it is empty.

**Versioning**: model `MAJOR.MINOR.PATCH`; MAJOR = tokenizer or architecture change (incompatible checkpoints and adapters), MINOR = new training, PATCH = fix. Each release records tokenizer hash, context length and adapter base hash.

**Model card and datasheet**: generated per release; no card, no stable release.
