# annotations
Human data for instruction tuning and safety, collected in the studio.
- **Instructions**: prompt + response written by an annotator; needs 2 approvals from *other* reviewers (four-eyes) before it is exported as training text.
- **Preferences**: two model outputs for a prompt, rater picks the better one (kept as JSONL for later preference tuning).
- **Red-team**: prompt, model output, category (politica, religiao, raca, povos-indigenas, genero, saude, violencia, outro) and verdict (safe / unsafe / biased); the summary shows the failure rate per category.
Identities are self-declared names (the studio has no login yet), so treat the four-eyes rule as process support, not security.
