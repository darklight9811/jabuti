# tokenizers
Toggleable per modality. Implement `Tokenizer`, call `register()`. `text/` ships bytes now (BPE later); `image/` (patch/VQ) and `audio/` (codec) are placeholders for your own.

`text/bpe.ts`: GPT-2 byte-level BPE (`loadBPE(id, dir)` from vocab.json + merges.txt). `TokenizerSpec` lets the workspace and jobs describe tokenizers so restarts and remote workers rebuild them.
