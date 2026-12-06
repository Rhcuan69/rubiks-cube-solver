[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Rhcuan69/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Rhcuan69/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver — 6 December 2026

A from-scratch two-phase solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3×3×3 cubes in a single run, with the shortest solutions it can find.

## How it works

`main.ts` (Node 22, no dependencies, only `node:fs` and `node:path`) implements Herbert Kociemba's two-phase algorithm in my own code:

- **Cube model** — cubie form (`cp`, `co`, `ep`, `eo`) with the six face turns, parsed from the 54-letter Kociemba facelet string.
- **Coordinates** — phase 1 tracks corner twist (2,187), edge flip (2,048) and the middle-slice edge positions (495); phase 2 tracks corner permutation, U/D edge permutation (40,320 each) and slice permutation (24).
- **Tables built at run time** — move tables and breadth-first pruning tables are generated when the program starts, so the repository ships no lookup data and stays far under the 1 MiB cap.
- **Search** — depth-first phase 1 into the subgroup G1, then phase 2 with only `U, D, R2, L2, F2, B2`. Total lengths are tried short to long (18 → 22), so the first solution found is the shortest this method finds. Work is budgeted by **node count, never by the clock**, so two runs write byte-identical answers.

## Results on the practice set

| | Score (of 1,000,000) |
|---|---|
| House baseline (two-phase 1.0.0) | 585,405 |
| **This solver** | **667,388** |

Solution lengths on the 10 practice cubes: 20, 20, 20, 20, 19, 20, 21, 18, 19, 20 — all solved, all 10 instances answered, whole set in ~32 s locally (limit 60 s).

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` for every instance.

## License

MIT — see [LICENSE](LICENSE).
