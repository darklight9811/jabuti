# datasets
`SourceConfig` (folder | inline) -> `DataSource`; `Mixture` weights sources and picks a tokenizer per source; `makeBatcher` yields shifted-window batches (seed = shard, so each worker draws different data); `describeSource` feeds studio charts; `workspace.json` persists it all.
