# governance
Provenance, licences, PII and deletion for training data (LGPD-minded).
- **Manifest**: sha256 per sample + licence/origin, signed with this node's Ed25519 key; `drift` shows added/removed/modified files since signing.
- **Allow-list** (`Policy`): jobs refuse sources whose licence/origin is not allowed.
- **PII**: CPF/CNPJ (check digits validated), e-mail, BR phone. `redact` or `drop` at read time, inside `datasets`. Regex only: names/addresses are **not** detected.
- **Deletion requests**: by sample hash; approved ones are excluded from every future job, including on remote workers (the hash list travels with the job).
