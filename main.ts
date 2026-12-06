// Rubik's Cube solver — my own two-phase solver, written from scratch for
// rubiks-cube-solver-01-run-20261206. It reads every /input/<id>/cube.txt
// (a 54-letter facelet string) and writes /output/<id>/solution.txt, a
// whitespace-separated move string in the half-turn metric.
//
// Method: Herbert Kociemba's two-phase algorithm, implemented here with my
// own cube model, my own coordinate tables and my own search. Phase 1 drives
// the cube into the subgroup G1 (all corners and edges oriented, the four
// middle-slice edges inside the slice); phase 2 finishes it using only
// U, D, R2, L2, F2, B2. Both phases are depth-first searches guided by
// pruning tables built at run time by breadth-first search, so the entry
// ships no lookup data and stays far under the 1 MiB repository cap.
//
// The search tries total lengths from short to long and returns the first
// solution it finds, which is the shortest this method finds. Work is
// budgeted by node count, never by the clock, so two runs of the program
// write byte-identical answers (the rules require determinism).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces in Kociemba order. A corner is named by its three faces, an edge by
// its two; positions are numbered URF UFL ULB UBR DFR DLF DBL DRB (corners)
// and UR UF UL UB DR DF DL DB FR FL BL BR (edges).
const FACES = 'URFDLB';

// The six quarter turns, as cubie data. For a move m, cp[to] says which old
// corner position's cubie lands at `to`, co[to] the twist it gains there;
// ep/eo the same for edges. A move applies as: newCp[to] = cp[m.cp[to]],
// newCo[to] = (co[m.cp[to]] + m.co[to]) % 3 (edges mod 2). These six rows
// are the geometry of the cube itself: U turns the up layer, R the right,
// and so on, each face seen clockwise from outside.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// A move number is face * 3 + power: 0 quarter, 1 half, 2 counter-quarter.
const moveFace = (m: number): number => (m / 3) | 0;
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube as four plain arrays. `apply` multiplies the cube by a move number.
interface CubeState { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function solvedCube(): CubeState {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c: CubeState): CubeState {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyMove(c: CubeState, m: number): void {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = new Array<number>(8); const co = new Array<number>(8);
    const ep = new Array<number>(12); const eo = new Array<number>(12);
    for (let to = 0; to < 8; to++) { const from = face.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + face.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = face.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + face.eo[to]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
}
function isSolved(c: CubeState): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each corner and edge, from the net: faces U R F D L B
// in order, nine facelets each read row by row as seen from outside.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names none.
function cubeFromFacelets(s: string): CubeState | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
// Phase 1 tracks twist (corner orientation, 0..2186), flip (edge orientation,
// 0..2047) and slice (where the four middle-slice edges sit, 0..494).
// Phase 2 tracks corner permutation (0..40319), the permutation of the eight
// U/D edges (0..40319) and the permutation of the four slice edges (0..23).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (n: number, k: number): number => {
  if (n < k || k < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};
function twistOf(co: number[]): number { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo: number[]): number { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function sliceOf(ep: number[]): number {
  // Where the four middle-slice edges sit, ranked so the solved cube is 0:
  // with the slice edges at sorted positions p0<p1<p2<p3, the rank uses the
  // reversed positions (11-p3, 11-p2, 11-p1, 11-p0) as a combination index.
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return Cnk(11 - pos[3], 1) + Cnk(11 - pos[2], 2) + Cnk(11 - pos[1], 3) + Cnk(11 - pos[0], 4);
}
function permRank(p: number[]): number {
  let r = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(rank: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    out.push(avail.splice(q, 1)[0]);
  }
  return out;
}
function cornerPermOf(cp: number[]): number { return permRank(cp); }
function edgePermOf(ep: number[]): number {
  // The eight U/D edges (values 0..7) as they sit in positions 0..7.
  const p: number[] = [];
  for (let i = 0; i < 8; i++) p.push(ep[i]);
  return permRank(p);
}
function slicePermOf(ep: number[]): number {
  const p: number[] = [];
  for (let i = 8; i < 12; i++) p.push(ep[i] - 8);
  return permRank(p);
}

// Decode a coordinate back into a (partial) cube, so move tables can be built
// by applying a move and re-encoding. Undetermined parts stay solved.
function cubeOfTwist(t: number): CubeState {
  const c = solvedCube();
  let x = t;
  for (let i = 0; i < 7; i++) { c.co[i] = x % 3; x = (x / 3) | 0; }
  let sum = 0; for (let i = 0; i < 7; i++) sum += c.co[i];
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubeOfFlip(f: number): CubeState {
  const c = solvedCube();
  let x = f;
  for (let i = 0; i < 11; i++) { c.eo[i] = x % 2; x = (x / 2) | 0; }
  let sum = 0; for (let i = 0; i < 11; i++) sum += c.eo[i];
  c.eo[11] = sum % 2;
  return c;
}
function cubeOfSlice(s: number): CubeState {
  const c = solvedCube();
  let r = s;
  const q: number[] = [];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (Cnk(n + 1, k) <= r) n++;
    q.unshift(n);
    r -= Cnk(n, k);
  }
  // Undo the reversed ranking: slice positions are 11-q3, 11-q2, 11-q1, 11-q0.
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  // Put slice edges (8..11) at `pos`, the other edges keep their places.
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = new Array<number>(12);
  let si = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + si++ : rest.shift() as number;
  c.ep = ep;
  return c;
}
function cubeOfCornerPerm(r: number): CubeState {
  const c = solvedCube();
  c.cp = permUnrank(r, 8);
  return c;
}
function cubeOfEdgePerm(r: number): CubeState {
  const c = solvedCube();
  const p = permUnrank(r, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubeOfSlicePerm(r: number): CubeState {
  const c = solvedCube();
  const p = permUnrank(r, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------------------------------------------------------------- move tables
// twistMove[t*18+m], flipMove[f*18+m], sliceMove[s*18+m]: the coordinate
// after move m. Phase 2 uses only the ten G1 moves U U2 U' D D2 D'
// R2 L2 F2 B2, so its tables are built for those ten alone.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function buildMoveTable(size: number, decode: (v: number) => CubeState, encode: (c: CubeState) => number, moves: number[]): Int32Array {
  const table = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    for (let mi = 0; mi < moves.length; mi++) {
      const c = decode(v);
      applyMove(c, moves[mi]);
      table[v * moves.length + mi] = encode(c);
    }
  }
  return table;
}
const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
let twistMove: Int32Array;
let flipMove: Int32Array;
let sliceMove: Int32Array;
let cornerPermMove: Int32Array;
let edgePermMove: Int32Array;
let slicePermMove: Int32Array;

// ---------------------------------------------------------------- pruning tables
// Breadth-first distances in coordinate subspaces, as bytes (255 = unreached).
// Phase 1: slice x twist and slice x flip. Phase 2: slice-perm x corner-perm
// and slice-perm x edge-perm. Each is an admissible heuristic for its phase.
function buildPruneTable(rows: number, cols: number, rowMove: Int32Array, colMove: Int32Array, moves: number[], rowLen: number, colLen: number): Uint8Array {
  const table = new Uint8Array(rows * cols).fill(255);
  const queue = new Int32Array(rows * cols);
  let head = 0; let tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const depth = table[cur];
    const row = (cur / cols) | 0;
    const col = cur % cols;
    for (let mi = 0; mi < moves.length; mi++) {
      const nRow = rowMove[row * rowLen + mi];
      const nCol = colMove[col * colLen + mi];
      const next = nRow * cols + nCol;
      if (table[next] === 255) {
        table[next] = depth + 1;
        queue[tail++] = next;
      }
    }
  }
  return table;
}
let pruneSliceTwist: Uint8Array;
let pruneSliceFlip: Uint8Array;
let pruneSliceCorner: Uint8Array;
let pruneSliceEdge: Uint8Array;

// ---------------------------------------------------------------- search
// Node budget: work is counted in search nodes, never in wall time, so the
// program is deterministic. Each total length gets its own budget, so a
// failed try at a short length cannot starve the longer lengths that will
// certainly work; the budgets were tuned so the whole set of ten cubes
// finishes well inside the 60-second wall on one CPU.
const NODES_PER_TOTAL = [800000, 1500000, 2000000, 3000000, 4000000];
let nodes = 0;
let nodeLimit = 0;
let aborted = false;

function h1(twist: number, flip: number, slice: number): number {
  const a = pruneSliceTwist[slice * 2187 + twist];
  const b = pruneSliceFlip[slice * 2048 + flip];
  return a > b ? a : b;
}
function h2(cornerPerm: number, edgePerm: number, slicePerm: number): number {
  const a = pruneSliceCorner[slicePerm * 40320 + cornerPerm];
  const b = pruneSliceEdge[slicePerm * 40320 + edgePerm];
  return a > b ? a : b;
}

// Two moves in a row on the same face, or on opposite faces in the wrong
// order, only repeat a state already reached shorter: skip them.
function moveOk(prevFace: number, m: number): boolean {
  const f = moveFace(m);
  if (f === prevFace) return false;
  const opp = (prevFace + 3) % 6;
  if (f === opp && f < prevFace) return false;
  return true;
}

// Phase 2: from a G1 cube, depth-first to depth `limit` using the ten G1
// moves. `prevFace` is the face of the last phase-1 move, so the first
// phase-2 move is pruned against it too (a solution must not waste a move
// repeating a face across the phase boundary). A solved cube at ANY depth
// up to the limit is a hit, not only at exactly the limit: a shorter
// solution is still a solution. Returns the move list, or null.
function searchPhase2(cube: CubeState, limit: number, prevFace: number): number[] | null {
  const cp0 = cornerPermOf(cube.cp);
  const ep0 = edgePermOf(cube.ep);
  const sp0 = slicePermOf(cube.ep);
  const path: number[] = [];
  let found: number[] | null = null;
  const dfs = (cp: number, ep: number, sp: number, depth: number, prevFace: number): boolean => {
    if (found !== null || aborted) return true;
    if (++nodes > nodeLimit) { aborted = true; return true; }
    if (cp === 0 && ep === 0 && sp === 0) { found = path.slice(); return true; }
    if (depth === limit) return false;
    if (h2(cp, ep, sp) > limit - depth) return false;
    for (let mi = 0; mi < PHASE2_MOVES.length; mi++) {
      const m = PHASE2_MOVES[mi];
      if (!moveOk(prevFace, m)) continue;
      const ncp = cornerPermMove[cp * 10 + mi];
      const nep = edgePermMove[ep * 10 + mi];
      const nsp = slicePermMove[sp * 10 + mi];
      if (depth + 1 + h2(ncp, nep, nsp) > limit) continue;
      path.push(m);
      if (dfs(ncp, nep, nsp, depth + 1, moveFace(m))) return true;
      path.pop();
    }
    return false;
  };
  dfs(cp0, ep0, sp0, 0, prevFace);
  return found;
}

// One total length: phase 1 to depth d1 for d1 = 0..total, and at every
// G1 state found at depth d1, phase 2 with the moves left. The d1 loop
// matters: it keeps phase 1 shallow (its tree to depth 22 would be
// astronomical) and lets phase 2 do the rest. A solution's length is at
// most `total`, often less, since phase 2 stops as soon as the cube is
// solved. Returns the move list, or null.
function searchLength(start: CubeState, total: number): number[] | null {
  const t0 = twistOf(start.co);
  const f0 = flipOf(start.eo);
  const s0 = sliceOf(start.ep);
  const path: number[] = [];
  let answer: number[] | null = null;
  const dfs1 = (twist: number, flip: number, slice: number, depth: number, d1: number, prevFace: number): boolean => {
    if (answer !== null || aborted) return true;
    if (++nodes > nodeLimit) { aborted = true; return true; }
    if (h1(twist, flip, slice) > d1 - depth) return false;
    if (depth === d1) {
      if (twist === 0 && flip === 0 && slice === 0) {
        const mid = cloneCube(start);
        for (const m of path) applyMove(mid, m);
        const p2 = searchPhase2(mid, total - d1, path.length > 0 ? moveFace(path[path.length - 1]) : -1);
        if (p2 !== null) { answer = path.concat(p2); return true; }
      }
      return false;
    }
    for (let m = 0; m < 18; m++) {
      if (!moveOk(prevFace, m)) continue;
      const nt = twistMove[twist * 18 + m];
      const nf = flipMove[flip * 18 + m];
      const ns = sliceMove[slice * 18 + m];
      if (depth + 1 + h1(nt, nf, ns) > d1) continue;
      path.push(m);
      if (dfs1(nt, nf, ns, depth + 1, d1, moveFace(m))) return true;
      path.pop();
    }
    return false;
  };
  for (let d1 = 0; d1 <= total && answer === null && !aborted; d1++) {
    dfs1(t0, f0, s0, 0, d1, -1);
  }
  return answer;
}

// Solve one cube: try total lengths short to long; the first hit is the
// shortest this method finds within its budgets. If every short length
// runs out of nodes, fall back to a wide 22-move search, which always
// finds a solution for these scrambles.
function solveCube(cube: CubeState): number[] {
  const totals = [18, 19, 20, 21, 22];
  for (let i = 0; i < totals.length; i++) {
    nodes = 0;
    aborted = false;
    nodeLimit = NODES_PER_TOTAL[i];
    const ans = searchLength(cube, totals[i]);
    if (ans !== null) return ans;
  }
  nodes = 0;
  aborted = false;
  nodeLimit = NODES_PER_TOTAL[5] * 2;
  const ans = searchLength(cube, 22);
  if (ans !== null) return ans;
  throw new Error('no solution found');
}

// ---------------------------------------------------------------- tables setup
function buildTables(): void {
  twistMove = buildMoveTable(2187, cubeOfTwist, (c) => twistOf(c.co), ALL_MOVES);
  flipMove = buildMoveTable(2048, cubeOfFlip, (c) => flipOf(c.eo), ALL_MOVES);
  sliceMove = buildMoveTable(495, cubeOfSlice, (c) => sliceOf(c.ep), ALL_MOVES);
  cornerPermMove = buildMoveTable(40320, cubeOfCornerPerm, (c) => cornerPermOf(c.cp), PHASE2_MOVES);
  edgePermMove = buildMoveTable(40320, cubeOfEdgePerm, (c) => edgePermOf(c.ep), PHASE2_MOVES);
  slicePermMove = buildMoveTable(24, cubeOfSlicePerm, (c) => slicePermOf(c.ep), PHASE2_MOVES);
  pruneSliceTwist = buildPruneTable(495, 2187, sliceMove, twistMove, ALL_MOVES, 18, 18);
  pruneSliceFlip = buildPruneTable(495, 2048, sliceMove, flipMove, ALL_MOVES, 18, 18);
  pruneSliceCorner = buildPruneTable(24, 40320, slicePermMove, cornerPermMove, PHASE2_MOVES, 10, 10);
  pruneSliceEdge = buildPruneTable(24, 40320, slicePermMove, edgePermMove, PHASE2_MOVES, 10, 10);
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildTables();
for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
