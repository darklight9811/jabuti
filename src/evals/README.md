# evals
Drop `*.jsonl` files into `data/evals/`; each is a task named after the file.
- **choice**: `{"prompt": "...", "choices": ["A", "B", ...], "answer": 0}`. Scored by length-normalised log-likelihood of each choice. Any multiple-choice or classification benchmark (ENEM, OAB, BLUEX, ASSIN/ASSIN2, HateBR) converts to this. Convert them yourself from the official releases and check each licence; none are bundled.
- **text**: `{"text": "..."}`. Perplexity (lower is better).
- **human**: `{"prompt": "..."}`. Outputs go to a rating queue in the studio (1-5); score is the mean rating. Use this for the held-out domain set (legal, bureaucracy, health triage, support) with Brazilian raters.

Every finished training run is evaluated automatically and shows up on the leaderboard.

## Task families, provenance, breakdowns (issue 37)
- `data/evals/*.jsonl` = family `general`; `data/evals/<family>/*.jsonl` = a family (`culture/history` is task id `culture/history`). Item kinds: choice (`choices`+`answer`), short (`answers`, normalised whole-word match: accents/case/punctuation ignored), text (perplexity), human (rated).
- Any item may carry `meta`: `lang, region, topic, difficulty, category, severity, source, license, reviewer, split`. Results include a breakdown of mean item score per value of each of those fields, the family, and a hash of the checkpoint weights.
- Strict families (`STRICT` in `tasks.ts`; `culture` needs source, license, reviewer, topic, region) reject items missing provenance; the loader lists them (file:line, reason) and the studio shows them under the leaderboard.
- `meta.split: "heldout"` items run only when "held-out split" is ticked, so the private split is not tuned against; keep that file out of the repo or the public data dir.
- Adding items: write lines like the fixtures in `fixtures/culture/`, authored (not translated) by a Brazilian reviewer who signs in `meta.reviewer`. Open-ended rubric items use kind human with `rubric`.
- Limit: breakdown is accuracy per field only; rubric/model-assisted rating of open items is the existing human queue.

## English, code, cross-lingual and the base comparison (issue 34)
- Suites by task id prefix: `pt/…`, `en/…`, `code/…`, `cross/…` (the `culture` and `safety` families count as PT). Fetch public datasets yourself (MMLU/HellaSwag/HumanEval style), convert to the jsonl formats here, and respect their licences; only tiny fixtures live in the repo.
- Code items: `{prompt, tests}`; the greedy completion is appended to `prompt` and run with `tests` in `sandbox.ts` (Bun subprocess, empty env, temp cwd, wall-clock kill). pass@1. Process isolation only: run untrusted benchmarks in a container.
- `GET /api/evals/report?ckpt=&base=&threshold=` (studio "compare to base" panel) lists every shared task with base, now, relative change; a task regresses when worse by more than the threshold (ppl inverted). Also shows per-suite means and the PT-EN gap.
- CI: `bun src/cli.ts evals-gate --ckpt latest --base base:name --threshold 0.05` exits 1 on any regression.
