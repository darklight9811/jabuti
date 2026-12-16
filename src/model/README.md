# model
GPT decoder on `tensor`. Config: vocab, ctx, dim, heads, layers. Output head tied to embeddings.
`getWeights/setWeights/getGrads/setGrads` expose flat Float32Arrays: the unit of exchange for `distributed`.
