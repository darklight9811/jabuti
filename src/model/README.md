# model
GPT decoder on `tensor`. Config: vocab, ctx, dim, heads, layers. Output head tied to embeddings.
`getWeights/setWeights/getGrads/setGrads` expose flat Float32Arrays: the unit of exchange for `distributed`.

**Open checkpoints:** `loadGPT2(dir)` reads HF GPT-2-family `config.json` + `model.safetensors` (F32/F16/BF16) into this architecture (per-head q/k/v/o with biases); `toGPT2` exports back. The mapping is tested by round trip, **not yet against a real downloaded checkpoint**.
