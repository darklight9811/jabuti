# model
GPT decoder on `tensor`. Config: vocab, ctx, dim, heads, layers. Output head tied to embeddings.
`getWeights/setWeights/getGrads/setGrads` expose flat Float32Arrays: the unit of exchange for `distributed`.

**Open checkpoints:** `loadGPT2(dir)` reads HF GPT-2-family `config.json` + `model.safetensors` (F32/F16/BF16) into this architecture (per-head q/k/v/o with biases); `toGPT2` exports back. The mapping is tested by round trip, **not yet against a real downloaded checkpoint**.

**LoRA:** `cfg.lora = {rank, alpha, targets}` adds low-rank adapters (A random, B zero) on q/k/v/o/w1/w2 and freezes the base. `model.trainable` is the adapter set; `getWeights(m, true)` and grads cover only those, so distributed jobs ship adapters only. `withLora`, `mergeLora` (fold into W), `saveAdapter`/`applyAdapter` (small `.adapter` file referencing its base).
