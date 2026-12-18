# governance
Provenance, licences, PII and deletion for training data (LGPD-minded).
- **Manifest**: sha256 per sample + licence/origin, its root hash lets you detect edits; `drift` shows added/removed/modified files since it was built.
- **Allow-list** (`Policy`): jobs refuse sources whose licence/origin is not allowed.
- **PII**: CPF/CNPJ (check digits validated), e-mail, BR phone. `redact` or `drop` at read time, inside `datasets`. Regex only: names/addresses are **not** detected.
- **Deletion requests**: by sample hash; approved ones are excluded from every future job, including on remote workers (the hash list travels with the job).
- **Hash chain**: each manifest has an `id` (hash of source, licence, origin, time, entries root and `prev`) and `prev` (the `id` of the source's previous manifest). Every rebuild appends its record to `chain/<source>.jsonl`; `verifyChain` fails if a record is edited, removed or reordered. `GET /api/gov/manifest` reports `chain: {length, valid}`. Manifests built before this have no `id` and still verify by their root.
- **Checkpoints flagged**: when a run finishes it writes `lineage/<run>.json` (start time, sources read). `GET /api/gov` returns `flagged`: runs that started before an approved request for one of their sources (conservative: it does not check that the sample was in the source). Studio: Settings > Policy > Deletion requests (approve, see flagged runs). Runs from before this have no lineage and are not flagged.
