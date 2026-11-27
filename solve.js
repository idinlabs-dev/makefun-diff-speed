// solve.js — a fast drop-in replacement for makefun-diff 1.0.0.
//
// run(input) returns, for input { old, new }, exactly the patch string
// makefun-diff 1.0.0 returns: "makefun-diff/1 old=N new=M hunks=H
// deleted=D inserted=I", then one "@ os ol ns nl" hunk header per hunk and
// one line per line the hunk covers ("=" kept, "-" deleted, "+" inserted;
// a line that ends its text with no newline is written with one and
// followed by a "%" line). Lines are cut after every "\n"; the last line
// with no "\n" is a line too, and two lines are equal only when they are
// the same code units, newline or its absence included.
//
// The edit script is the one the reference's own header states: the
// common prefix of lines is kept, then the common suffix of the lines
// left; between them Myers's greedy forward search, which on each
// diagonal keeps the path reaching furthest into the old text and, when
// a deletion and an insertion reach the same point, takes the deletion,
// never moves past either text's end, and follows every run of equal
// lines as far as it goes; the first path to reach both ends is the
// script. Each run of changes between two kept lines lists its
// deletions, then its insertions; a hunk holds every change run with up
// to 3 kept lines before and after it, and two runs with at most 6 kept
// lines between them share a hunk.
//
// Speed comes from never allocating per edit: lines are scanned once
// with indexOf into offset buffers, interned to integer tokens through
// one open-addressing hash table (hash hits are always verified by a
// real code-unit comparison, never trusted alone), and the Myers search
// runs on integer tokens with its trace in one flat, growing Int32Array
// — no path objects, no per-line edit objects, no string splitting.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Number of lines in a text: one per "\n", plus a last line with none. */
function countLines(text) {
  if (text.length === 0) return 0;
  let c = 0;
  let p = -1;
  while ((p = text.indexOf('\n', p + 1)) !== -1) c++;
  return text.charCodeAt(text.length - 1) === 10 ? c : c + 1;
}

/**
 * One scan of a text into line offsets and a 32-bit FNV-1a hash per
 * line, over the line's exact code units (its "\n", or its absence,
 * included). No substrings are built here.
 */
function scanLines(text) {
  const n = countLines(text);
  const starts = new Int32Array(n);
  const ends = new Int32Array(n);
  const hashes = new Uint32Array(n);
  let pos = 0;
  for (let i = 0; i < n; i++) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl + 1;
    starts[i] = pos;
    ends[i] = end;
    let h = 0x811c9dc5;
    for (let p = pos; p < end; p++) {
      h ^= text.charCodeAt(p);
      h = Math.imul(h, 0x01000193);
    }
    hashes[i] = h >>> 0;
    pos = end;
  }
  return { starts, ends, hashes, n };
}

/** True when line i of (textX, scanX) equals line j of (textY, scanY). */
function linesEqual(textX, scanX, i, textY, scanY, j) {
  const xs = scanX.starts[i];
  const xe = scanX.ends[i];
  const ys = scanY.starts[j];
  const ye = scanY.ends[j];
  if (xe - xs !== ye - ys) return false;
  for (let p = 0; p < xe - xs; p++) {
    if (textX.charCodeAt(xs + p) !== textY.charCodeAt(ys + p)) return false;
  }
  return true;
}

/**
 * Intern the old text's lines to integer tokens (token = line index + 1
 * in first-seen order) and probe the new text's lines against the same
 * table. A new line that matches no old line gets token 0: it can never
 * compare equal to anything, which is all Myers ever asks of it, since
 * the search only ever compares an old line with a new line.
 */
function intern(textA, scanA, textB, scanB) {
  let size = 16;
  while (size < scanA.n * 2) size <<= 1;
  const mask = size - 1;
  const tabHash = new Uint32Array(size);
  const tabTok = new Int32Array(size); // 0 = empty slot
  const tabLine = new Int32Array(size); // the old line a token stands for
  const tokA = new Int32Array(scanA.n);
  const tokB = new Int32Array(scanB.n);
  let nextTok = 0;
  for (let i = 0; i < scanA.n; i++) {
    const h = scanA.hashes[i];
    let j = h & mask;
    for (;;) {
      const t = tabTok[j];
      if (t === 0) {
        tabHash[j] = h;
        tabTok[j] = ++nextTok;
        tabLine[j] = i;
        tokA[i] = nextTok;
        break;
      }
      if (tabHash[j] === h && linesEqual(textA, scanA, i, textA, scanA, tabLine[j])) {
        tokA[i] = t;
        break;
      }
      j = (j + 1) & mask;
    }
  }
  for (let i = 0; i < scanB.n; i++) {
    const h = scanB.hashes[i];
    let j = h & mask;
    for (;;) {
      const t = tabTok[j];
      if (t === 0) break; // no old line matches: token stays 0
      if (tabHash[j] === h && linesEqual(textA, scanA, tabLine[j], textB, scanB, i)) {
        tokB[i] = t;
        break;
      }
      j = (j + 1) & mask;
    }
  }
  return { tokA, tokB };
}

/**
 * Myers's greedy forward search on the middle slices tokA[pre..N-suf)
 * and tokB[pre..M-suf), of lengths n and m. Returns { trace, rowOff, D }
 * where trace holds, for each d = 0..D, the d+1 furthest x values on the
 * diagonals k = -d..d step 2, packed flat (row d starts at d*(d+1)/2).
 *
 * The inner loop is kept deliberately flat: the middle slices are
 * subarray views (no pre+ arithmetic in the snake), the trace is
 * written through a running index, and the two edge diagonals are
 * handled apart so the middle loop carries no range checks.
 */
function myersForward(tokA, tokB, pre, n, m) {
  const aMid = tokA.subarray(pre, pre + n);
  const bMid = tokB.subarray(pre, pre + m);
  const off = n + m;
  const V = new Int32Array(2 * off + 1);
  V.fill(-1);
  let traceCap = 1 << 20;
  let trace = new Int32Array(traceCap);
  const rowOff = (d) => (d * (d + 1)) >> 1;
  const ensure = (need) => {
    if (need <= traceCap) return;
    let nc = traceCap;
    while (nc < need) nc <<= 1;
    const nt = new Int32Array(nc);
    nt.set(trace);
    trace = nt;
    traceCap = nc;
  };

  // d = 0: the opening snake.
  let x = 0;
  let y = 0;
  while (x < n && y < m && aMid[x] === bMid[y]) {
    x++;
    y++;
  }
  V[off] = x;
  trace[0] = x;
  if (x === n && y === m) return { trace, rowOff, D: 0 };

  let D = -1;
  for (let d = 1; d <= n + m; d++) {
    ensure(((d + 1) * (d + 2)) >> 1);
    let ti = rowOff(d);
    // k = -d: insertion only, from diagonal k+1 = -(d-1).
    {
      const k = -d;
      let xx = -1;
      const v = V[k + 1 + off];
      if (v >= 0 && v - (k + 1) + 1 <= m) xx = v;
      if (xx >= 0) {
        let yy = xx - k;
        while (xx < n && yy < m && aMid[xx] === bMid[yy]) {
          xx++;
          yy++;
        }
      }
      V[k + off] = xx;
      trace[ti++] = xx;
    }
    // Middle diagonals: both a deletion (from k-1) and an insertion
    // (from k+1) are in range; take the further x, deletion on a tie.
    for (let k = -d + 2; k <= d - 2; k += 2) {
      const vD = V[k - 1 + off];
      const vI = V[k + 1 + off];
      let xDel = -1;
      let xIns = -1;
      if (vD >= 0 && vD + 1 <= n) xDel = vD + 1;
      if (vI >= 0 && vI - (k + 1) + 1 <= m) xIns = vI;
      let xx = xDel;
      if (xIns >= 0 && (xx < 0 || xIns > xx)) xx = xIns;
      if (xx >= 0) {
        let yy = xx - k;
        while (xx < n && yy < m && aMid[xx] === bMid[yy]) {
          xx++;
          yy++;
        }
      }
      V[k + off] = xx;
      trace[ti++] = xx;
    }
    // k = d: deletion only, from diagonal k-1 = d-1.
    {
      const k = d;
      let xx = -1;
      const v = V[k - 1 + off];
      if (v >= 0 && v + 1 <= n) xx = v + 1;
      if (xx >= 0) {
        let yy = xx - k;
        while (xx < n && yy < m && aMid[xx] === bMid[yy]) {
          xx++;
          yy++;
        }
      }
      V[k + off] = xx;
      trace[ti++] = xx;
    }
    if (V[n - m + off] === n) {
      D = d;
      break;
    }
  }
  if (D < 0) throw new Error('myers: no path to the ends');
  return { trace, rowOff, D };
}

/**
 * Walk the trace back from (n, m) and fill the middle edit script into
 * opKind/opIdx, written from the end so the finished arrays read in
 * forward order. opKind: 0 keep, 1 delete (old mid index), 2 insert
 * (new mid index). Returns the number of ops written.
 */
function myersBacktrack(trace, rowOff, D, n, m) {
  const opsKind = new Int8Array(n + m);
  const opsIdx = new Int32Array(n + m);
  let w = n + m;
  let x = n;
  let y = m;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const vDown = k - 1 >= -(d - 1) ? trace[rowOff(d - 1) + ((k - 1 + (d - 1)) >> 1)] : -1;
    const vUp = k + 1 <= d - 1 ? trace[rowOff(d - 1) + ((k + 1 + (d - 1)) >> 1)] : -1;
    const delValid = vDown >= 0 && vDown + 1 <= n;
    const insValid = vUp >= 0 && vUp - (k + 1) + 1 <= m;
    const xDel = delValid ? vDown + 1 : -1;
    const xIns = insValid ? vUp : -1;
    let isDel;
    if (delValid && insValid) isDel = xDel >= xIns;
    else if (delValid) isDel = true;
    else if (insValid) isDel = false;
    else throw new Error('myers backtrack: no move');
    let px;
    let py;
    let editKind;
    let editIdx;
    if (isDel) {
      px = vDown + 1;
      py = px - k;
      editKind = DEL;
      editIdx = vDown;
    } else {
      px = vUp;
      py = vUp - (k + 1) + 1;
      editKind = INS;
      editIdx = vUp - (k + 1);
    }
    // The snake back from (x, y) to (px, py): kept lines, count x - px.
    const keeps = x - px;
    for (let i = keeps - 1; i >= 0; i--) {
      opsKind[--w] = KEEP;
      opsIdx[w] = px + i;
    }
    opsKind[--w] = editKind;
    opsIdx[w] = editIdx;
    if (isDel) {
      x = vDown;
      y = vDown - (k - 1);
    } else {
      x = vUp;
      y = vUp - (k + 1);
    }
  }
  return { opsKind, opsIdx, start: w };
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  const oldText = input.old;
  const newText = input.new;

  if (oldText === newText) {
    const n = countLines(oldText);
    return `makefun-diff/1 old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  const scanA = scanLines(oldText);
  const scanB = scanLines(newText);
  const N = scanA.n;
  const M = scanB.n;
  const { tokA, tokB } = intern(oldText, scanA, newText, scanB);

  // Longest common prefix, then longest common suffix, of the lines left.
  let pre = 0;
  while (pre < N && pre < M && tokA[pre] === tokB[pre]) pre++;
  let suf = 0;
  while (suf < N - pre && suf < M - pre && tokA[N - 1 - suf] === tokB[M - 1 - suf]) suf++;
  const n = N - pre - suf;
  const m = M - pre - suf;

  // The middle edit script as (kind, mid index) ops in forward order.
  let opsKind;
  let opsIdx;
  let opsStart;
  let opsLen;
  if (n === 0 && m === 0) {
    opsKind = new Int8Array(0);
    opsIdx = new Int32Array(0);
    opsStart = 0;
    opsLen = 0;
  } else if (n === 0) {
    opsKind = new Int8Array(m).fill(INS);
    opsIdx = new Int32Array(m);
    for (let i = 0; i < m; i++) opsIdx[i] = i;
    opsStart = 0;
    opsLen = m;
  } else if (m === 0) {
    opsKind = new Int8Array(n).fill(DEL);
    opsIdx = new Int32Array(n);
    for (let i = 0; i < n; i++) opsIdx[i] = i;
    opsStart = 0;
    opsLen = n;
  } else {
    const { trace, rowOff, D } = myersForward(tokA, tokB, pre, n, m);
    const back = myersBacktrack(trace, rowOff, D, n, m);
    opsKind = back.opsKind;
    opsIdx = back.opsIdx;
    opsStart = back.start;
    opsLen = n + m - back.start;
  }

  // Materialise the full op sequence (prefix keeps, middle ops, suffix
  // keeps) as (kind, old line index, new line index) triples.
  const total = pre + opsLen + suf;
  const kinds = new Int8Array(total);
  const aIdx = new Int32Array(total);
  const bIdx = new Int32Array(total);
  let t = 0;
  for (let i = 0; i < pre; i++) {
    kinds[t] = KEEP;
    aIdx[t] = i;
    bIdx[t] = i;
    t++;
  }
  for (let o = 0; o < opsLen; o++) {
    const kind = opsKind[opsStart + o];
    const mid = opsIdx[opsStart + o];
    kinds[t] = kind;
    if (kind === KEEP) {
      aIdx[t] = pre + mid;
      bIdx[t] = pre + mid;
    } else if (kind === DEL) {
      aIdx[t] = pre + mid;
      bIdx[t] = pre + mid + 0; // insertion point in the new text; set below
      bIdx[t] = -1;
    } else {
      aIdx[t] = -1;
      bIdx[t] = pre + mid;
    }
    t++;
  }
  for (let i = 0; i < suf; i++) {
    kinds[t] = KEEP;
    aIdx[t] = N - suf + i;
    bIdx[t] = M - suf + i;
    t++;
  }
  // Fill the insertion points: walk the triples once, tracking the
  // running old/new line numbers (a DEL consumes an old line, an INS a
  // new one, a KEEP both).
  let ra = 0;
  let rb = 0;
  for (let i = 0; i < total; i++) {
    if (kinds[i] === KEEP) {
      aIdx[i] = ra;
      bIdx[i] = rb;
      ra++;
      rb++;
    } else if (kinds[i] === DEL) {
      aIdx[i] = ra;
      bIdx[i] = rb;
      ra++;
    } else {
      aIdx[i] = ra;
      bIdx[i] = rb;
      rb++;
    }
  }

  // Count deletions and insertions; find the change clusters.
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < total; i++) {
    if (kinds[i] === DEL) deleted++;
    else if (kinds[i] === INS) inserted++;
  }
  const clusters = []; // [first, last] item indices, inclusive
  for (let i = 0; i < total; ) {
    if (kinds[i] === KEEP) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < total && kinds[j + 1] !== KEEP) j++;
    clusters.push([i, j]);
    i = j + 1;
  }

  // Merge clusters whose kept gap is at most 6 into one hunk each.
  const hunks = []; // [firstItem, lastItem] inclusive, with context
  for (let c = 0; c < clusters.length; c++) {
    let first = clusters[c][0];
    let last = clusters[c][1];
    while (c + 1 < clusters.length) {
      const gap = clusters[c + 1][0] - last - 1; // kept items between
      if (gap > 6) break;
      last = clusters[c + 1][1];
      c++;
    }
    let start = first;
    let before = 0;
    while (start > 0 && before < 3 && kinds[start - 1] === KEEP) {
      start--;
      before++;
    }
    let end = last;
    let after = 0;
    while (end + 1 < total && after < 3 && kinds[end + 1] === KEEP) {
      end++;
      after++;
    }
    hunks.push([start, end]);
  }

  // Emit the patch.
  const out = [];
  out.push(`makefun-diff/1 old=${N} new=${M} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`);
  for (const [start, end] of hunks) {
    // Header: os = 1 + old lines before the hunk, ol = old lines it
    // covers; ns and nl the same in the new text.
    let ol = 0;
    let nl = 0;
    for (let i = start; i <= end; i++) {
      if (kinds[i] === KEEP || kinds[i] === DEL) ol++;
      if (kinds[i] === KEEP || kinds[i] === INS) nl++;
    }
    out.push(`@ ${aIdx[start] + 1} ${ol} ${bIdx[start] + 1} ${nl}\n`);
    for (let i = start; i <= end; ) {
      if (kinds[i] === KEEP) {
        const ai = aIdx[i];
        const line = oldText.slice(scanA.starts[ai], scanA.ends[ai]);
        out.push(`=${line}`);
        if (scanA.ends[ai] === scanA.starts[ai] || oldText.charCodeAt(scanA.ends[ai] - 1) !== 10) {
          out.push('\n%\n');
        }
        i++;
        continue;
      }
      // One change cluster: its deletions first, then its insertions.
      let j = i;
      while (j <= end && kinds[j] !== KEEP) j++;
      for (let k = i; k < j; k++) {
        if (kinds[k] !== DEL) continue;
        const ai = aIdx[k];
        const line = oldText.slice(scanA.starts[ai], scanA.ends[ai]);
        out.push(`-${line}`);
        if (oldText.charCodeAt(scanA.ends[ai] - 1) !== 10) out.push('\n%\n');
      }
      for (let k = i; k < j; k++) {
        if (kinds[k] !== INS) continue;
        const bi = bIdx[k];
        const line = newText.slice(scanB.starts[bi], scanB.ends[bi]);
        out.push(`+${line}`);
        if (newText.charCodeAt(scanB.ends[bi] - 1) !== 10) out.push('\n%\n');
      }
      i = j;
    }
  }
  return out.join('');
}

export default run;

