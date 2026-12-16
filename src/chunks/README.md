# chunks
Content-addressed storage for anything big: base checkpoints, adapters, datasets.
- Files and folders are cut into 1 MiB chunks stored under their sha256; a **manifest** lists the chunks and its own hash is the **ref**. Identical bytes always give the same ref.
- `fetchRef` pulls a ref from any peers: asks who holds what, takes **rarest chunks first**, runs several downloads at once, **verifies every chunk by hash**, skips peers that are down or serve corrupt data. Partial seeders combine.
- Every studio node seeds what it holds (`/chunks/:hash`, `/chunks/have`, `/refs/:ref`, `/refs/:ref/status`), so a peer that has finished downloading immediately helps the next one.
- Jobs can say `base: "ref:<hash>"` and `{kind: "ref"}` sources; each worker fetches them into its own store (`JABUTI_CHUNKS`, `JABUTI_CACHE`) instead of needing a shared disk.
- Manifests cannot write outside the destination folder (checked in `materialize`).
Peers are a list of URLs you maintain; discovery (DHT/tracker) belongs with the p2p transport (PR 21). The studio does not authenticate peers: a node serves chunks to anyone who knows the hash.
