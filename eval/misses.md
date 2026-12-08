# Misses log

Every defect a human reviewer or production found later in a PR that
`/preflight` had reviewed. Each entry becomes a fixture branch and a key
entry in `expected.json`; reviewer prompts change only when the eval shows the
change catches the miss without raising noise.

| Date | PR | What slipped through | Lens that should have caught it | Why it did not | Fixture branch |
|---|---|---|---|---|---|
| 2026-12-08 | a private repo's PR (idempotency key + migration) | A concurrency test claimed to cover an advisory lock, but its threads only synchronised at start: with every lock call stubbed out it still passed 6 of 6 times | tests | Reviewers flagged *missing* tests, not a test that passes without the guard; the closest finding was about lock release | to do |
