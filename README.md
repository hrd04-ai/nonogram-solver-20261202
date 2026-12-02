# Nonogram Solver — make.fun nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/hrd04-ai/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/hrd04-ai/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Bounty: https://make.fun/bounty/nonogram-solver-01-run-20261202

One Node 22 program (`main.ts`) that answers every nonogram in a set of
10 puzzles in a single run. Each instance gives `puzzle.txt` (width,
height, then row clues top to bottom and column clues left to right);
the program writes `solution.txt` — one `#`/`.` row per grid row —
satisfying every clue. Every instance is always answered in the stated
format, even if search runs out of budget (a correctly sized fallback
grid is written instead).

## Algorithm

1. **Exact line solving.** Each row/column is solved exactly with a
   forward/backward dynamic program over block placements: for every
   cell it decides whether the cell can be filled, can be empty, both,
   or neither (contradiction). Cells possible in only one way are
   forced. Lines are re-solved to a fixed point with dirty-line queues.
2. **Probing.** Unknown cells (most constrained first) are tentatively
   set each way and propagated. A contradiction forces the opposite
   value; cells forced identically under both guesses are merged.
3. **Search.** Depth-first backtracking on the most constrained
   unknown cell, with propagation and light probing at every node.

Search is budgeted by counted line-solve work — never by the wall
clock — and all orderings are deterministic, so two executions write
byte-identical outputs. Puzzles are solved smallest-first so easy wins
bank before the shared budget thins. No network, no dependencies:
Node built-ins only.

## Run

The grader runs `node /bot/main.ts` with instances under `/input/<id>/`
and answers written to `/output/<id>/solution.txt`. Locally:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` default to `/input` and
`/output`. The program resolves everything from those two directories,
so it runs correctly from any working directory.
