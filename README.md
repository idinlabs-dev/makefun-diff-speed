# Diff Speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/idinlabs-dev/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/idinlabs-dev/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in replacement for **makefun-diff 1.0.0** — the exact same
patch strings, about **2.9× faster** on the practice set (548 ms vs
1,590 ms mean CPU time over 9 paired rounds; 95% CI lower bound on the
saving: 961 ms).

## Layout

- `solve.js` — the fast implementation. `run({ old, new })` returns the
  makefun-diff 1.0.0 patch string for the two texts.
- `main.ts` — the entrypoint the harness runs (`node main.ts`): reads
  every case from `/input/cases.json`, answers each with `run`, writes
  `/output/answers.json`.

## How it is faster

- Lines are scanned once with `indexOf` into offset buffers — never
  `split('\n')` — and interned to integer tokens through one
  open-addressing hash table (hash hits are always verified by a real
  code-unit comparison, never trusted alone).
- Myers's greedy forward search runs on integer tokens with its trace
  in one flat, growing `Int32Array`: no path objects, no per-line edit
  objects, no string comparisons in the hot loop.
- The exact tie-break of the reference is kept: on each diagonal the
  path reaching furthest into the old text wins, deletion on a tie, no
  move past either text's end, every snake followed to its end. Each
  change run lists its deletions before its insertions; hunks hold up
  to 3 kept lines before and after, and runs at most 6 kept lines apart
  share a hunk.

## Verification

- 38 hand-written probes (empty texts, bare endings, CRLF, repeated
  lines, hunk merge/split at exactly 6/7 kept lines): identical.
- 20,000 small random fuzz cases: identical.
- 500 freshly generated cases from the competition's own generator:
  identical.
- Practice set (4 cases, ~1 MB texts each): identical to the reference
  answers.

## License

MIT — see `LICENSE`.
