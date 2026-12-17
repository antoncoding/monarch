# Working on Monarch

Start from the user action and the observable result. Treat a suggested cause as a hypothesis. Investigate across the affected path, then make the smallest change that fixes it and preserves existing behavior. Do not add production dependencies unless requested.

## Fixing bugs

- Reproduce the reported symptom. If the failure is intermittent, recreate the relevant conditions, such as an unavailable provider or an expired cache.
- Replay the same scenario after the fix. For a page failure, check what the user can see and do. For a provider rejection, check the exact request against the provider. For a performance issue, verify both the cost and the user outcome.
- Keep regression tests that distinguish a working version from a broken one. During iteration, rerun the checks affected by the change.
- Report the before and after observations. If replay is blocked, explain what the closest check proves and what remains unverified.

## Project references

- Use [the technical overview](docs/TECHNICAL_OVERVIEW.md) to locate the relevant code. Check the current implementation and read the shared fetcher's outcome contract before changing a caller.
- Consult the applicable [validation guidance](docs/VALIDATIONS.md) when choosing how to verify the change. Keep wallet, permission, pricing and data integrity safeguards intact.
- Project skills live in [.claude/skills](.claude/skills). Use the relevant SKILL.md for data-and-state-management, transaction-hooks, ui-components, icons or feature-structure.
