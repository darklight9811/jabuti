# cards
Model cards and datasheets generated from recorded release data (`ReleaseInput`, `DatasheetInput`), never written by hand.
- `buildCard(input)`: pure and deterministic (no network, no model calls); output is a versioned JSON (`jabuti.card/1`) with a content hash. Missing data becomes `gaps`, authored fields stay `needsReview` until a maintainer signs them off. `cardBlockers(card)` is what the release pipeline (#50) calls: a stable release is refused with any gap or unreviewed field; nightly is not.
- Redaction is structural: restricted red-team items and approver node ids are dropped while building (governance shows counts only), so no renderer can leak them.
- `renderCard(card, "en"|"pt")`: Markdown from the same data (numbers identical, only the prose differs; a test keeps them in sync). `hfFrontMatter` for Hugging Face. `diffCards` for the release diff. `cardIntact` detects tampering against the signed hash.
- `buildDatasheet`: composition, language/region shares, licences, preprocessing counts (from the real PII report), bias notes (regional skew, missing region metadata), gaps.
- Studio API: `POST /api/cards/build` (card, blockers, md PT/EN, HF header, optional diff against `previous`), `POST /api/cards/datasheet`.
Not built: the studio card editor/sign-off UI and the diff viewer; wiring the inputs from live slices (evals, bench, provenance) is by passing their summaries in `ReleaseInput`.
