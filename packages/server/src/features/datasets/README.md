# datasets
`SourceConfig` (folder | inline | synthetic | ...) -> `DataSource`; `Mixture` weights sources and picks a tokenizer per source; `makeBatcher` yields shifted-window batches (seed = shard, so each worker draws different data); `describeSource` feeds studio charts; `workspace.json` persists it all.

**Token cache:** with `JABUTI_TOKENS` set (the server sets it to `<data>/token-cache`) each source is tokenized once into a binary file keyed by its config, file list/sizes/mtimes and the tokenizer, then read in windows; later starts and every worker on the machine reuse it, and memory stays flat. A build stops at `JABUTI_MAX_TOKENS` (default 256M) so a multi-GB import cannot make the first start run for ever (it keeps the first shards). Without the variable (tests, cli) sources are encoded into memory as before.

**Synthetic datasets:** `{kind: "synthetic", code, count}` runs the JavaScript `count` times, one sample per returned value, with `row` (the sample number, from 0) and `faker`/`fakerPT_BR` (seeded). It runs in QuickJS (`io/synthetic.ts`), not in the server's JavaScript engine, because the code travels to machines that join a run. `io/faker.bundle.txt` is built by `bun install`.

**Quality report:** `qualityReport` (`GET /api/datasets/report?source=`) reads a text source's first samples and measures repeats, short or noisy samples, broken characters, leftover HTML, personal data and repetitive wording, each against a fixed limit, and turns them into a 0-100 `score`. The last report of each source is kept in the database until its settings or files change.
