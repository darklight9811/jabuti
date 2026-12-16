# bilingual
Language-aware data policy for a PT-BR + English (+ code) model.
- `langOf` / `langScores` / `isCodeSwitched`: small rule-based language id (function words + accents; code by symbols/keywords). Good for sentences and source files, not a general identifier; short text may be "unknown".
- Mixtures carry `targets` (share per language) and entries carry `lang` (or are detected from the source). With targets the batcher draws a language first, then a source of that language by weight, so realized token shares track the targets; languages with no source are skipped and the rest renormalised.
- `PRESETS`: `adapt-to-PT-BR` (60 PT / 25 EN / 10 code / 5 parallel: keeps a replay slice against forgetting), `bilingual-balanced`, `from-scratch-bilingual`.
- Studio: lang tag per entry, targets inputs, preset menu, "measure realized" table (target vs realized over 300 real batches).
