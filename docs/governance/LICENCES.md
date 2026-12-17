# Licence matrix
> **DRAFT: pending legal and community review. Not legal advice.**

| artefact | proposed licence | note |
|---|---|---|
| code | Apache-2.0 | DCO sign-off, no CLA |
| model weights | decided per release from the inputs (below) | the base model's terms flow down |
| adapters | same as the weights they are based on | |
| evaluation sets | CC-BY-4.0, but `safety`/red-team items restricted | evaluation items are never training data |
| generated datasets | the most restrictive input licence | |

`checkLicences(inputs, output)` (`src/charter`): permissive inputs are ok, share-alike inputs warn unless the output matches, non-commercial inputs block a commercial release, missing licence blocks, custom base-model terms warn. The matrix is an assumption-level aid; **whether weights are derivative works of training data is unsettled law in Brazil and elsewhere: ask a lawyer before the first stable release.**

## Acceptable use
No use for harassment, deception about the model's nature, generating child sexual abuse material, targeted surveillance or violence. Violations are reported to the contact in the disclosure policy; the project can revoke official distribution and network access, and can not police private use of already-downloaded weights.
