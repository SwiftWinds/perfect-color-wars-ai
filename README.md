# Color Wars: verified second-player win

The 5×5 game is solved from the starting position: **player 2 can force a win against every legal player-1 strategy**

When the AI plays second it follows a verified winning strategy, without heuristic evaluation or a search timeout

## Play

Play at **[colorwars.mateowang.dev](https://colorwars.mateowang.dev)**

You play second by default. You’re blue and the red AI opens in the center. You can force a win with perfect play. Use **Play first** above the board to go for a survival record against the verified second-player AI. Switch back with **Play second**. Changing sides during a round asks before starting over

When the AI opens, it has **1.5 seconds of thinking time per move**. It takes a proven move when available. If the search runs out of time, it plays a legal estimate that may be suboptimal. Animations add time separately. Undo, New game and switching sides cancel pending searches. Reloading restores the moves actually played

**Eval bar** is off by default and remembers your choice in this browser. Positive numbers favor you (blue), negative numbers favor the AI (red) and 0.0 is even. These scores estimate board strength from tile ownership, dots and neighboring squares. A full bar marks a proven win

**M5** means you can force a win in five of your moves against the longest defense. **−M5** means the AI can. If the strategy book proves who wins but only gives an upper bound on the number of moves, the bar names the winning side while it looks for the shortest win

While the bar is on and the board is waiting for you, a separate browser worker searches progressively deeper with alpha-beta pruning and a bounded cache. Depth counts individual moves by both players. Each completed depth can update the estimate. Only a forced terminal result can produce an exact move count. Analysis stops on a proof, a move, a hidden tab or when you switch the bar off. It has no fixed time limit and runs independently of the AI’s move timer

The website lives in `web/` and uses the verified strategies in `proofs/`. No AI API or backend is required. The browser handles the game and animation locally

For the terminal game, use Python 3.10 or newer:

```sh
python3 game_cli.py
```

Choose `2` for human versus AI. Enter zero-based `row column` coordinates. Enter `u` to undo your turn and the AI response

### Website development and deployment

```sh
npm ci
npm test
npm run dev
```

Cloudflare Workers Builds deploys pushes to `main` from this repository. The build command is `npm test && npm run build` and the deploy command is `npx wrangler deploy`. The Worker is `perfect-color-wars-ai` in the `happymvw@gmail.com` Cloudflare account, and serves `colorwars.mateowang.dev`. Non-production branches and pull requests receive Cloudflare previews. Cloudflare runs the proof and record tests before deploying each change

Preview builds run `npx wrangler preview`; keep the `previews` block in `wrangler.jsonc` so new branches inherit this configuration. Preview deployments leave the production game unchanged

Cloudflare's GitHub app posts its build status and a direct preview link on each pull request. The comment can appear after the build check finishes; no deployment workflow or Cloudflare secret is needed in GitHub Actions

`npm test` independently verifies the 8,745 original strategy positions, the 210 additional positions in `proofs/first.json` and the first-player lines in `proofs/first-lines.json`. It plays all 25 openings against the second-player AI. The build also checks the additional lines before creating a sorted binary index for the browser. Personal survival records are stored only in the player's browser; a turn is one human move, including the opening placement

## What was proved

- All 25 first moves are covered
- The full strategy certificate has 10,624 nodes
- The compact, independently checked strategy book contains 8,745 distinct positions
- Every possible human response to the prescribed AI moves is covered
- A strictly decreasing integer bound proves termination within 72 total moves, including both opening placements
- The bound is sufficient to prove victory; it is not a claim that 72 is the fastest possible forced win

This is a solved starting game and a complete winning policy for player 2. It is not a tablebase of every arbitrary 5×5 board. In the Python solver, imported positions outside the policy are searched separately and can return `UNKNOWN` when their resource limit is reached. `UNKNOWN` never means a draw or an optimal move

## When the website plays first

The red AI opens in the center. Player two still has a forced win, but a human can deviate at any turn. The website tries three ways to prove an optimal move within the time limit

1. Look up a verified win or loss under all eight board symmetries. When multiple winning certificates match, following the smallest remaining bound keeps the proof decreasing
2. Eliminate moves that give the opponent a certified win. A sole remaining option is optimal regardless of its value. During the opening, two different move orders can also lead to the same position. For every human reply to a candidate move, the AI checks whether it can force a win or match every unrefuted continuation of an alternative against some human reply. That proves the candidate is at least as good as the alternative
3. Run `web/exact.mjs` in a worker. Proof-number search uses estimates only to choose what to explore. A terminal elimination proves a loss for the next player. One losing child proves a win, and a loss requires a winning child for every move. Unfinished searches cannot certify anything. The worker passes the remaining win bound forward to prevent choosing a new, longer proof every turn

The worker also advances a complete minimax search over paths with no repeated position. Infinite play counts as a draw. A player who can force a win can always decrease the number of plies required, so no forced win needs to revisit a position. Only repetitions on the current path count as draws. A depth cutoff causes another pass. The solver remains exact given sufficient time and memory

The browser policy in `web/timed.mjs` enforces one deadline across the optional proof download and the worker. At the deadline or on worker failure it stops the search and uses the fallback from `web/evaluation.mjs`. That compares moves against the strongest immediate reply, favoring terminal wins and known proofs over estimated board strength. An estimated move clears the previous win bound. The second-player policy uses only its complete verified book

In each additional proof, `start` is a row-major move history using `a` through `y`. `win` reports whether the side to move can force victory. `choices` contains one letter per newly visited winning position in depth-first order. The checker reconstructs every reply to each winning move, rejects cycles and verifies all terminal outcomes. The browser downloads the resulting index only for diagonal or middle-of-edge placements

## Verify it yourself

No compiler or external dependency is needed to replay the proof

```sh
python3 verify_solution.py
python3 -m unittest discover -s tests -v
```

The first command replays the strategy with `Game`, checks every opponent reply, and checks the compact book independently with the immutable transition engine. At a winning position, the chosen move must lead to a losing position with a smaller bound. At a losing position, **every** legal move must lead to a winning position with a smaller bound. These strict decreases prevent circular “proofs” that merely repeat forever

The tests also play the real AI against all 25 openings with the human always choosing the reply with the largest remaining bound, plus 100 seeded random human games

Optional native search tests and rebuilding:

```sh
make test
python3 generate_proofs.py
```

The native solvers require a C++17 compiler with 128-bit integer support, such as Clang or GCC. `generate_proofs.py` searches the six symmetry classes afresh, verifies every certificate, and then rebuilds the combined proof and book. A failed search leaves the existing solution intact

To rebuild only the compact book from the included certificates:

```sh
python3 build_book.py
```

## Rules and the iPhone comparison

The target is Color Wars in [JindoBlu’s 1 2 3 4 Player Games](https://apps.apple.com/us/app/1-2-3-4-player-games/id1635978552), with two players on a 5×5 board

1. Each player first places a 3 on a different empty square
2. Subsequently, players can only select a square they own, adding 1
3. A square reaching at least 4 queues an explosion
4. Each queued explosion sends 1 to every on-board orthogonal neighbor, captures those neighbors, then empties its source square
5. Every incoming increment that leaves a neighbor at least 4 queues another explosion; multiple queued pulses for the same square are intentional in this ruleset
6. The entire current wave finishes before checking whether a player has been eliminated

The repeated-pulse behavior is supported by [recorded iPhone gameplay at 1:13–1:18](https://www.youtube.com/watch?v=MG18TaKPM4U&t=73s). `fixtures/iphone-wave.json` transcribes the starting board, chosen move, and all 25 displayed cells after the reaction

On that example, repeated pulses reproduce all 25 displayed cells. A once-only clear-to-zero simulation differs at two cells; subtracting four differs at three. The game’s terminal display shows at most four dots, so this comparison does not claim to read hidden values above four

The recording is historical footage, not a live verification of the latest app release. The solver’s mathematical guarantee applies to the explicitly documented rules above

## Fixes to the original project

- Legal moves are snapshots, so playing and undoing a branch cannot silently skip other legal moves
- Victory is checked after the current wave, matching the observed iPhone board
- Playing after game over and undoing an empty history are rejected
- The depth-10 piece-count guess was replaced with the certified policy and exact proof search

## Search implementation

`native/solver.cpp` provides iterative deepening, alpha-beta pruning, full-key transposition bounds, move ordering and all eight square symmetries

`native/proof_number.cpp` provides proof-number search on a shared directed acyclic graph. The key includes remaining search horizon through the node depth, so sharing does not introduce graph cycles. Rotated/reflected positions share nodes, and exported certificates translate all moves back into the actual coordinates

Successful proofs are checked by Python’s separate mutable game engine. The compact book is checked by the immutable engine. The solvers never use an evaluation heuristic to declare a win or loss; ordering only decides which branches to explore first

```sh
python3 solver.py                    # LOSS for the player starting the game
python3 solver.py m                  # WIN after player 1 starts in the center
python3 solver.py m --proof-number --seconds 60 --depth 96 --max-nodes 5000000 --certificate center.json
```

Move histories use `a` through `y`, row-major. The general exhaustive graph solver (`--graph`) also handles draws through retrograde analysis, but can exhaust its state budget on large reachable graphs

## Other implementations and prior work

I found existing games and AIs, but no verified published perfect solver for this exact ruleset in the sources checked

- [Gabriel-Dalton/colour-wars](https://github.com/Gabriel-Dalton/colour-wars): a close 5×5 implementation with starting threes, classic/open modes and multiplayer
- [AliHamza16/color-wars](https://github.com/AliHamza16/color-wars): a C++ Chain Reaction variant with time-limited minimax and a heuristic evaluation
- [Ahmad Syafiq’s 2025 paper](https://informatika.stei.itb.ac.id/~rinaldi.munir/Stmik/2024-2025/Makalah2025/Makalah-IF2211-Strategi-Algoritma-2025%20%2871%29.pdf), with [Java source](https://github.com/iammadsfq/Chain-Reaction-Game-13523135): a related 5×5 JindoBlu-inspired AI evaluated at depth five, not a perfect-play proof
- [notshridhar/chain-reaction-ai](https://github.com/notshridhar/chain-reaction-ai): a two-player minimax/MCTS implementation with a heuristic evaluation; its empty-square moves and degree-based explosion thresholds differ from this game
- [ArhabJahin/Color-Wars-Game](https://github.com/ArhabJahin/Color-Wars-Game): its README describes MCTS and reinforcement-learning components, rather than a solved-game result
- [chenyu’s Color Wars variant](https://chenyu76.github.io/program/color_wars/index.html): explicitly based on JindoBlu’s minigame, with altered maps and player counts

[Pascal Pons’s Connect Four series](https://blog.gamesolver.org/) supplied the requested inspiration. Proof-number search and independently replayable strategy certificates were the decisive additions for this game

## Three- and four-player work

See [MULTIPLAYER.md](MULTIPLAYER.md) for the separate multiplayer investigation, verified kingmaker positions and explicit remaining unknowns. These modes are not yet fully solved
