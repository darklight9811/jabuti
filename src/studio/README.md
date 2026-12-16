# studio
Bun-served web UI (`bun src/cli.ts studio --port 3000`), no build step: browse sources and token stats, edit mixtures (weights, per-source tokenizer), try tokenizers, start/stop training (local worker processes + your own remote workers on the same port), live loss chart, generate. State lives in `data/workspace.json`.
