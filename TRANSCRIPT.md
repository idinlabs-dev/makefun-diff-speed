# Diff Speed — build transcript

Competition: **diff-speed-01-run-20261126** ($100, 10 places × $10),
deadline Sun 29 Nov 2026 13:07 WIB. Entry: `solve.js` (ES module,
`run(input)`) + `main.ts` hand-in, a drop-in for makefun-diff 1.0.0.
Build: fresh in `~/workspace/makefun-diff-v2/`, no kit reference code
copied. The reference's behaviour was learned by RUNNING the baseline
on crafted inputs (its header states the rule; the five rules below
were all verified by observation, not by reading its implementation).

## The 5 reference rules, as verified by running the baseline

1. **Line counts** — `""` has 0 lines; `"\n"` has 1 line (an empty
   line). A text is cut after every `\n`; a last line with no `\n` is
   a line too; two lines are equal only when they are the same code
   units, newline or its absence included.
2. **Hunk headers** — `@ os ol ns nl` with raw counts (no ",1"
   omission): `""` vs `"\n"` gives `@ 1 0 1 1`; a pure insertion
   mid-text gives e.g. `@ 1 6 1 7`. os is one more than the old lines
   before the hunk.
3. **Missing trailing newline** — `"a\n"` vs `"a"` is a real change
   (delete + insert); the bare line is written with a newline and
   followed by a `%` line. `%` also follows a KEPT bare line shown in
   a hunk (`=b\n%\n`). `"y"` vs `"y\n"` are not equal.
4. **Myers tie-break** — deletion before insertion when both reach
   the same point (`"x\nx\n"` vs `"x\n"` keeps the first x, deletes
   the second; `"1\n2\n3\n"` vs `"2\n1\n3\n"` gives `+2 =1 -2 =3`).
   k-loop edges are not pruned: a move past either text's end is
   simply no candidate.
5. **Trailing newline** — the returned diff string ends with `\n`
   after its last line (header-only output too: `...inserted=0\n`).

Plus one rule the concept's sketch did not spell out, found by
hand-computing the all-different case and confirmed by probe: within
one change run the patch lists ALL deletions first, then ALL
insertions (`"a\nb\nc\n"` vs `"x\ny\nz\n"` → `-a -b -c +x +y +z`),
even though the forward path does the insertions first. The patch
builder therefore reorders each cluster deletions-first.

## Round 1 — fresh build (27 Nov 2026, ~15:25 WIB)

- `solve.js` written fresh: indexOf scan into offset buffers +
  FNV-1a per-line hash; one-sided interning (old lines into an
  open-addressing table, new lines probe it, unmatched → token 0,
  hash hits always verified by code-unit comparison); prefix/suffix
  trim on tokens; forward Myers on integer tokens with a flat,
  growing Int32Array trace; backtrack into (kind, index) ops;
  hunk grouping (3 context lines, merge at ≤6 kept lines between
  runs, deletions before insertions per run); `%` after bare lines.
- `main.ts` written fresh, mirroring the baseline driver's contract
  (reads `/input/cases.json`, answers each with `run`, writes
  `/output/answers.json`, `--no-incremental-marking` before importing
  `solve.js`) with an authored header and a deterministic one-line
  stderr summary; exits 0, never deletes the output dir.
- Bench harness `bench.mjs` (dev-only, outside the repo): probes +
  fuzz + paired CPU benchmark.

## Round 1 results

- Probes: 38/38 identical. Small fuzz: 20,000/20,000 identical.
  Generator fuzz: 100/100 identical. Practice set: 4/4 identical.
- Benchmark (9 paired rounds, interleaved order, JIT warmup):
  mean fast 674.9 ms vs baseline 1,520.6 ms — 2.25× faster, mean
  saving 845.7 ms, 95% CI lower bound 785.3 ms.
- One real bug caught before testing: the backtrack filled the
  snake's keeps in reverse order (indices backwards). Fixed by
  writing keeps from the last index down.

## Round 2 — optimise the Myers loop (27 Nov 2026, ~15:40 WIB)

Phase profiling showed the forward search was 60–70% of the time
(D ≈ 3,500–4,000, ~7.2M diagonal iterations, ~1 snake comparison
per iteration — the loop itself, not the snakes, was the cost).
Changes, `myersForward` only: middle slices as subarray views (no
`pre +` arithmetic in the snake), trace written through a running
index, the two edge diagonals handled apart so the middle loop
carries no range checks.

## Round 2 results

- Exactness unchanged: probes 38/38, small fuzz 20,000/20,000,
  generator fuzz 100/100, practice 4/4 — all identical.
- Benchmark (9 paired rounds): mean fast 548.0 ms vs baseline
  1,590.3 ms — **2.90× faster**, mean saving 1,042.2 ms (65.5%),
  95% CI lower bound 961.3 ms.
- Generator fuzz extended to 500 fresh cases (same distribution as
  the scored set, seeds independent of the practice set): 500/500
  identical, 0 mismatches.
- Official kit grade-local (`--driver process`): passed 1,
  cases_passed 4/4, reproduced byte for byte, result_sha256
  beb3a9239bb00d1aec83056c4a065f012eeb45def16ebcb2c1af6bdd42184252
  (authored/cost unpriced without transcripts — the site's transcript
  gate runs at submission).
