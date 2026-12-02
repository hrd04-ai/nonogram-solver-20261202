// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// One run answers every instance under the input dir. Method: exact
// per-line solving (forward/backward DP over block placements) driven
// to a fixed point, full contradiction probing on unknown cells, then
// depth-first search that concentrates guesses in the most
// constrained line, with propagation and probing at every node. All
// search is budgeted by counted line-solve work (a global pool plus a
// per-puzzle allowance), never by the clock, and every choice is
// ordered deterministically, so two runs agree byte for byte.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Cell states.
const UNK = 0;
const FILL = 1;
const EMPT = 2;

// Work budgets, counted in line-solve calls. The global pool is shared
// across the set (small puzzles first); each puzzle also has its own
// allowance so one hard puzzle cannot starve the rest. Sized so the
// whole set finishes well inside the 60 s wall on a slower sandbox.
let workLeft = 700000;
let puzzleWorkLeft = 0;

function spend(n: number): boolean {
  workLeft -= n;
  puzzleWorkLeft -= n;
  return workLeft >= 0 && puzzleWorkLeft >= 0;
}
function budgetOk(): boolean {
  return workLeft >= 0 && puzzleWorkLeft >= 0;
}

interface Puzzle {
  w: number;
  h: number;
  rowClues: number[][];
  colClues: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const head = lines[0]!.trim().split(/\s+/).map(Number);
  const w = head[0]!;
  const h = head[1]!;
  const clue = (s: string): number[] => {
    const t = s.trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowClues: number[][] = [];
  for (let y = 0; y < h; y++) rowClues.push(clue(lines[1 + y] ?? '0'));
  const colClues: number[][] = [];
  for (let x = 0; x < w; x++) colClues.push(clue(lines[1 + h + x] ?? '0'));
  return { w, h, rowClues, colClues };
}

// Scratch buffers for the line DP, reused across calls (lines are at
// most 80 long with at most 40 blocks in this competition; longer
// lines fall back to fresh allocation).
const MAXN = 80;
const MAXW = 41;
const sGap = new Uint8Array((MAXN + 1) * MAXW);
const sEnd = new Uint8Array((MAXN + 1) * MAXW);
const sBgap = new Uint8Array((MAXN + 1) * MAXW);
const sBend = new Uint8Array((MAXN + 1) * MAXW);
const sNoFill = new Int32Array(MAXN + 1);
const sCanFill = new Uint8Array(MAXN);
const sCanEmpt = new Uint8Array(MAXN);

// Solve one line exactly. `cells` holds UNK/FILL/EMPT for the line.
// Returns null on contradiction, else an array with every cell that
// is forced in all completions filled in (unknowns stay UNK).
// Forward DP: gap[pos][j] = prefix [0,pos) uses blocks 0..j-1 and pos
// sits on a boundary (pos==0 or cell pos-1 empty); end[pos][j] =
// block j-1 ends exactly at pos. Backward DP mirrors it: bgap = pos
// on a boundary, bend = a block just ended at pos (separator owed).
function solveLine(cells: Int8Array, clue: number[]): Int8Array | null {
  const n = cells.length;
  const m = clue.length;
  if (!spend(1)) return cells; // out of budget: no new information
  // Fast path: a fully known line only needs its clue checked.
  let hasUnk = false;
  for (let i = 0; i < n; i++) if (cells[i] === UNK) { hasUnk = true; break; }
  if (!hasUnk) {
    let bi = 0;
    let run = 0;
    for (let i = 0; i <= n; i++) {
      const filled = i < n && cells[i] === FILL;
      if (filled) run++;
      else if (run > 0) {
        if (bi >= m || clue[bi] !== run) return null;
        bi++;
        run = 0;
      }
    }
    return bi === m ? cells : null;
  }
  if (m === 0) {
    const out = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      if (cells[i] === FILL) return null;
      out[i] = EMPT;
    }
    return out;
  }
  const W1 = m + 1;
  const useScratch = n <= MAXN && W1 <= MAXW;
  const gap = useScratch ? sGap : new Uint8Array((n + 1) * W1);
  const end = useScratch ? sEnd : new Uint8Array((n + 1) * W1);
  const bgap = useScratch ? sBgap : new Uint8Array((n + 1) * W1);
  const bend = useScratch ? sBend : new Uint8Array((n + 1) * W1);
  const noFill = useScratch ? sNoFill : new Int32Array(n + 1);
  const canFill = useScratch ? sCanFill : new Uint8Array(n);
  const canEmpt = useScratch ? sCanEmpt : new Uint8Array(n);
  const tableSize = (n + 1) * W1;
  gap.fill(0, 0, tableSize);
  end.fill(0, 0, tableSize);
  bgap.fill(0, 0, tableSize);
  bend.fill(0, 0, tableSize);
  canFill.fill(0, 0, n);
  canEmpt.fill(0, 0, n);
  // Prefix counts of cells that cannot be filled (known empty).
  noFill[0] = 0;
  for (let i = 0; i < n; i++) noFill[i + 1] = noFill[i]! + (cells[i] === EMPT ? 1 : 0);
  const segOk = (s: number, len: number): boolean =>
    s + len <= n && noFill[s + len]! - noFill[s]! === 0;

  gap[0] = 1; // gap[0][0]
  for (let pos = 0; pos <= n; pos++) {
    for (let j = 0; j <= m; j++) {
      const g = gap[pos * W1 + j]!;
      const e = end[pos * W1 + j]!;
      if (!g && !e) continue;
      if (pos < n && cells[pos] !== FILL) {
        // Cell pos empty: boundary moves right, block count unchanged.
        gap[(pos + 1) * W1 + j] = 1;
      }
      if (g && j < m) {
        const len = clue[j]!;
        if (segOk(pos, len)) end[(pos + len) * W1 + (j + 1)] = 1;
      }
    }
  }
  if (!gap[n * W1 + m] && !end[n * W1 + m]) return null;

  bgap[n * W1 + m] = 1;
  bend[n * W1 + m] = 1;
  for (let pos = n; pos >= 0; pos--) {
    for (let j = m; j >= 0; j--) {
      let g = bgap[pos * W1 + j]!;
      let e = bend[pos * W1 + j]!;
      if (pos < n && cells[pos] !== FILL) {
        // Boundary at pos: skip an empty cell, stay on a boundary.
        if (bgap[(pos + 1) * W1 + j]) g = 1;
        // Block ended at pos: one empty cell, then a boundary.
        if (bgap[(pos + 1) * W1 + j]) e = 1;
      }
      if (j < m && segOk(pos, clue[j]!)) {
        // Block j at pos: what follows starts as "block just ended",
        // which forces the separator before any next block.
        if (bend[(pos + clue[j]!) * W1 + (j + 1)]) g = 1;
      }
      bgap[pos * W1 + j] = g;
      bend[pos * W1 + j] = e;
    }
  }
  if (!bgap[0]) return null;

  // A block j placed at s covers [s, s+len): feasible when the prefix
  // reaches boundary s with j blocks done and the suffix from s+len
  // takes the remaining blocks (separator owed first).
  for (let j = 0; j < m; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= n; s++) {
      if (!gap[s * W1 + j] || !segOk(s, len)) continue;
      if (!bend[(s + len) * W1 + (j + 1)]) continue;
      for (let i = s; i < s + len; i++) canFill[i] = 1;
    }
  }
  // Cell i empty: reachable boundary/end at i, cell may be empty, and
  // the suffix from i+1 completes with the same block count.
  for (let i = 0; i < n; i++) {
    if (cells[i] === FILL) continue;
    for (let j = 0; j <= m; j++) {
      if (!gap[i * W1 + j] && !end[i * W1 + j]) continue;
      if (bgap[(i + 1) * W1 + j]) {
        canEmpt[i] = 1;
        break;
      }
    }
  }
  const out = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const f = canFill[i] === 1;
    const e = canEmpt[i] === 1;
    if (!f && !e) return null;
    if (cells[i] === FILL && !f) return null;
    if (cells[i] === EMPT && !e) return null;
    out[i] = f && !e ? FILL : e && !f ? EMPT : cells[i]!;
  }
  return out;
}

function getCol(grid: Int8Array, w: number, h: number, x: number): Int8Array {
  const line = new Int8Array(h);
  for (let y = 0; y < h; y++) line[y] = grid[y * w + x]!;
  return line;
}

// Propagate line solving to a fixed point, in place. Returns false on
// contradiction. With a seed cell (sx, sy) only that row/column start
// dirty — valid when the grid was already at a fixed point before the
// seed cell changed.
function propagate(grid: Int8Array, p: Puzzle, sx = -1, sy = -1): boolean {
  const { w, h } = p;
  const rowDirty = new Uint8Array(h);
  const colDirty = new Uint8Array(w);
  let anyRow = true;
  let anyCol = true;
  if (sx >= 0) {
    rowDirty[sy] = 1;
    colDirty[sx] = 1;
  } else {
    rowDirty.fill(1);
    colDirty.fill(1);
  }
  while (anyRow || anyCol) {
    if (anyRow) {
      anyRow = false;
      for (let y = 0; y < h; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        const line = grid.subarray(y * w, y * w + w).slice();
        const solved = solveLine(line, p.rowClues[y]!);
        if (solved === null) return false;
        for (let x = 0; x < w; x++) {
          const v = solved[x]!;
          if (v !== UNK && grid[y * w + x] === UNK) {
            grid[y * w + x] = v;
            if (!colDirty[x]) {
              colDirty[x] = 1;
              anyCol = true;
            }
          }
        }
      }
    }
    if (anyCol) {
      anyCol = false;
      for (let x = 0; x < w; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        const solved = solveLine(getCol(grid, w, h, x), p.colClues[x]!);
        if (solved === null) return false;
        for (let y = 0; y < h; y++) {
          const v = solved[y]!;
          if (v !== UNK && grid[y * w + x] === UNK) {
            grid[y * w + x] = v;
            if (!rowDirty[y]) {
              rowDirty[y] = 1;
              anyRow = true;
            }
          }
        }
      }
    }
    if (!budgetOk()) return true; // budget spent: keep partial grid
  }
  return true;
}

function countUnknown(grid: Int8Array): number {
  let c = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNK) c++;
  return c;
}

// Unknown-cell counts per row and column, for ordering probes/branches.
function lineUnknowns(grid: Int8Array, p: Puzzle): { rows: Int32Array; cols: Int32Array } {
  const rows = new Int32Array(p.h);
  const cols = new Int32Array(p.w);
  for (let y = 0; y < p.h; y++) {
    for (let x = 0; x < p.w; x++) {
      if (grid[y * p.w + x] === UNK) {
        rows[y]!++;
        cols[x]!++;
      }
    }
  }
  return { rows, cols };
}

// Probe unknown cells (most constrained first): try each value with
// line propagation; a contradiction forces the other value, and cells
// forced the same way under both values are merged. Repeats until a
// full pass changes nothing, the probe cap hits, or the work budget
// runs out. Returns false if the grid itself is contradictory.
function probe(grid: Int8Array, p: Puzzle, maxProbes: number): boolean {
  let probes = 0;
  let changed = true;
  while (changed && probes < maxProbes && budgetOk()) {
    changed = false;
    const { rows, cols } = lineUnknowns(grid, p);
    const order: number[] = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNK) order.push(i);
    order.sort((a, b) => {
      const sa = rows[Math.floor(a / p.w)]! + cols[a % p.w]!;
      const sb = rows[Math.floor(b / p.w)]! + cols[b % p.w]!;
      return sa - sb || a - b;
    });
    for (const idx of order) {
      if (probes >= maxProbes || !budgetOk()) break;
      if (grid[idx] !== UNK) continue;
      probes++;
      const px = idx % p.w;
      const py = Math.floor(idx / p.w);
      const gF = grid.slice();
      gF[idx] = FILL;
      const okF = propagate(gF, p, px, py);
      const gE = grid.slice();
      gE[idx] = EMPT;
      const okE = propagate(gE, p, px, py);
      if (!okF && !okE) return false;
      if (!okF) {
        grid.set(gE);
        changed = true;
        continue;
      }
      if (!okE) {
        grid.set(gF);
        changed = true;
        continue;
      }
      // Merge cells forced identically under both guesses.
      let merged = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNK && gF[i] !== UNK && gF[i] === gE[i]) {
          grid[i] = gF[i]!;
          merged = true;
        }
      }
      if (merged) {
        if (!propagate(grid, p)) return false;
        changed = true;
      }
    }
  }
  return true;
}

// Pick the branching cell: concentrate guesses in the single most
// constrained line (fewest unknowns; rows win ties, then lowest
// index) so a line fills up and starts forcing its crossings.
function pickBranch(grid: Int8Array, p: Puzzle): number {
  const { rows, cols } = lineUnknowns(grid, p);
  let bestRow = -1;
  let bestRowU = Infinity;
  for (let y = 0; y < p.h; y++) {
    if (rows[y]! > 0 && rows[y]! < bestRowU) {
      bestRowU = rows[y]!;
      bestRow = y;
    }
  }
  let bestCol = -1;
  let bestColU = Infinity;
  for (let x = 0; x < p.w; x++) {
    if (cols[x]! > 0 && cols[x]! < bestColU) {
      bestColU = cols[x]!;
      bestCol = x;
    }
  }
  if (bestRow < 0 && bestCol < 0) return -1;
  if (bestCol < 0 || bestRowU <= bestColU) {
    for (let x = 0; x < p.w; x++) {
      const i = bestRow * p.w + x;
      if (grid[i] === UNK) return i;
    }
  } else {
    for (let y = 0; y < p.h; y++) {
      const i = y * p.w + bestCol;
      if (grid[i] === UNK) return i;
    }
  }
  return -1;
}

// Depth-first search with propagation and probing at every node.
// Returns a completed grid, or null when this subtree fails / the
// work budget runs out.
function search(grid: Int8Array, p: Puzzle, depth: number, sx = -1, sy = -1): Int8Array | null {
  if (!propagate(grid, p, sx, sy)) return null;
  if (countUnknown(grid) === 0) return grid;
  if (!budgetOk()) return null;
  // Full probing at the root (capped when unknowns are huge, where a
  // full pass costs a lot and forces little); capped probing below.
  const probeCap =
    depth === 0 ? (countUnknown(grid) > 2500 ? 1200 : 1000000) : depth < 3 ? 600 : 200;
  if (!probe(grid, p, probeCap)) return null;
  if (countUnknown(grid) === 0) return grid;
  if (!budgetOk()) return null;
  const idx = pickBranch(grid, p);
  if (idx < 0) return grid;
  // Try the value matching the row's fill density first (deterministic).
  const y = Math.floor(idx / p.w);
  const clueSum = p.rowClues[y]!.reduce((a, b) => a + b, 0);
  const first = clueSum * 2 >= p.w ? FILL : EMPT;
  const second = first === FILL ? EMPT : FILL;
  for (const v of [first, second]) {
    const child = grid.slice();
    child[idx] = v;
    const r = search(child, p, depth + 1, idx % p.w, y);
    if (r !== null) return r;
    if (!budgetOk()) return null;
  }
  return null;
}

function solvePuzzle(p: Puzzle, allowance: number): Int8Array {
  puzzleWorkLeft = allowance;
  const grid = new Int8Array(p.w * p.h);
  const solved = search(grid, p, 0);
  if (solved !== null) return solved;
  // Fallback: keep whatever the root propagation/probing proved (the
  // grid was mutated in place), fill the rest empty. Always correctly
  // sized, so the instance stays answered.
  const out = grid.slice();
  for (let i = 0; i < out.length; i++) if (out[i] === UNK) out[i] = EMPT;
  return out;
}

function gridText(grid: Int8Array, p: Puzzle): string {
  const rows: string[] = [];
  for (let y = 0; y < p.h; y++) {
    let row = '';
    for (let x = 0; x < p.w; x++) row += grid[y * p.w + x] === FILL ? '#' : '.';
    rows.push(row);
  }
  return rows.join('\n') + '\n';
}

function main(): void {
  const ids = readdirSync(IN_DIR).sort();
  const jobs: { id: string; p: Puzzle }[] = [];
  for (const id of ids) {
    const text = readFileSync(join(IN_DIR, id, 'puzzle.txt'), 'utf8');
    jobs.push({ id, p: parsePuzzle(text) });
  }
  // Small puzzles first so easy wins bank before the budget thins.
  jobs.sort((a, b) => a.p.w * a.p.h - b.p.w * b.p.h || (a.id < b.id ? -1 : 1));
  for (const { id, p } of jobs) {
    const area = p.w * p.h;
    const allowance = area <= 800 ? 40000 : area <= 2200 ? 150000 : 70000;
    let answer: Int8Array;
    try {
      answer = solvePuzzle(p, allowance);
    } catch {
      answer = new Int8Array(area).fill(EMPT);
    }
    mkdirSync(join(OUT_DIR, id), { recursive: true });
    writeFileSync(join(OUT_DIR, id, 'solution.txt'), gridText(answer, p));
  }
}

main();
