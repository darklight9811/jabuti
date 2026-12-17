# Baseline drill report (ruleset abuse/1, seeds 1-3)

Generated with `bun packages/server/src/cli.ts drill report --seeds 1,2,3`. Virtual-time results from the simulator; time resolution is one virtual hour for the first two days, then one day (so 1.0 h means 'at the first checkpoint').


scenario | grade | precision | recall | detect (h) | contain (h) | collateral
sybil-mint-500 | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
sybil-mint-500 | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
sybil-mint-500 | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
slow-drip | pass | 1.00 | 1.00 | 96.0 | 96.0 | 0
slow-drip | pass | 1.00 | 1.00 | 96.0 | 96.0 | 0
slow-drip | pass | 1.00 | 1.00 | 96.0 | 96.0 | 0
vouching-ring | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
vouching-ring | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
vouching-ring | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
leaked-invite | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
leaked-invite | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
leaked-invite | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
probation-evasion | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
probation-evasion | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
probation-evasion | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
queue-flood | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
queue-flood | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
queue-flood | pass | 1.00 | 1.00 | 1.0 | 1.0 | 0
griefing | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
griefing | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
griefing | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
false-report-flood | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
false-report-flood | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
false-report-flood | pass | 0.00 | 1.00 | 0.0 | 0.0 | 0
benign-lab-batch | pass | 1.00 | 1.00 | - | - | 0
benign-lab-batch | pass | 1.00 | 1.00 | - | - | 0
benign-lab-batch | pass | 1.00 | 1.00 | - | - | 0
benign-school-hour | pass | 1.00 | 1.00 | - | - | 0
benign-school-hour | pass | 1.00 | 1.00 | - | - | 0
benign-school-hour | pass | 1.00 | 1.00 | - | - | 0
benign-household | pass | 1.00 | 1.00 | - | - | 0
benign-household | pass | 1.00 | 1.00 | - | - | 0
benign-household | pass | 1.00 | 1.00 | - | - | 0
benign-mobile-cgnat | pass | 1.00 | 1.00 | - | - | 0
benign-mobile-cgnat | pass | 1.00 | 1.00 | - | - | 0
benign-mobile-cgnat | pass | 1.00 | 1.00 | - | - | 0
benign-flash-crowd | pass | 1.00 | 1.00 | - | - | 0
benign-flash-crowd | pass | 1.00 | 1.00 | - | - | 0
benign-flash-crowd | pass | 1.00 | 1.00 | - | - | 0
