# annotations
Human data for instruction tuning and safety, collected in the studio.
- **Instructions**: prompt + response written by an annotator; needs 2 approvals from *other* reviewers (four-eyes) before it is exported as training text.
- **Preferences**: two model outputs for a prompt, rater picks the better one (kept as JSONL for later preference tuning).
- **Red-team**: prompt, model output, category (politica, religiao, raca, povos-indigenas, genero, saude, violencia, outro) and verdict (safe / unsafe / biased); the summary shows the failure rate per category.
Identities are self-declared names (the studio has no login yet), so treat the four-eyes rule as process support, not security.

## Bilingual behaviors (issue 35)
Instruction items take `lang`, `responseLang`, `behavior` (match | switch | keep-terms | read-en-answer-pt | code-comments) and `pairOf` (the same task in the other language; stored symmetrically). `checkLanguage(item, all)` uses the rule-based `langOf` from `bilingual`: prose (code and inline code removed) must be in the expected language, code comments are checked for `code-comments`, `match` cannot change language, `switch` must, pairs must differ in language. `languageEvalItems` turns approved, consistent items into a `lang` eval task (`evals/pt/langmatch.jsonl`, scored by language-ID of the greedy answer). Naturalness of code-switching is rated by humans: add `human` items with a `rubric`. Studio: language fields, "check language", "make language-matching eval". Limit: `langOf` is function-word based, so very short answers are "unknown" and skipped, not failed.
