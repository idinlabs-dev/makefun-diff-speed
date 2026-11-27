// main.ts — the entrypoint the harness runs: `node main.ts` (Node 22).
// Written by hand for this entry (not the kit's baseline driver): it
// reads every case from /input/cases.json (or $MAKEFUN_INPUT_DIR),
// answers each one alone with run() from ./solve.js, and writes
// /output/answers.json (or $MAKEFUN_OUTPUT_DIR) — a JSON array of the
// answers, one per case and in the cases' order. It exits 0 as soon as
// the file is written; it never listens, never waits, never fetches,
// and never deletes the output directory itself (the grader's /output
// is a bind-mount — only the answers file is written, nothing is
// removed). V8's incremental marking is switched off before solve.js
// is imported, the same tuning the house baseline runs with, so all of
// the diff work runs under it.
//
// Post-run summary (deterministic, one line on stderr): the number of
// cases answered and the total bytes of answers written, so a run's
// work is visible without opening the output file.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, set before solve.js is imported so all
// of its work runs under it (the rules allow an entry to tune V8's
// flags the same way the house baseline does).
setFlagsFromString('--no-incremental-marking');

/** solve.js, imported by its URL and typed by its contract. */
const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as { run: (input: unknown) => unknown };

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8')) as { id: string; input: unknown }[];
const answers: unknown[] = [];
for (const c of cases) answers.push(run(c.input));
const payload = JSON.stringify(answers);
mkdirSync(OUTPUT_DIR, { recursive: true });
writeFileSync(join(OUTPUT_DIR, 'answers.json'), payload);
console.error(`diff-speed: ${cases.length} cases answered, ${payload.length} answer bytes written to ${join(OUTPUT_DIR, 'answers.json')}`);
