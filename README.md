# Color Wars: verified second-player win

**Player 2 can force a win in 19 turns from the empty 5×5 board.** Opening in the center lets player 1 hold out until that last turn against the fastest attack

When the AI plays second it follows a verified winning strategy, without heuristic evaluation or a search timeout

## Play

Play at **[colorwars.mateowang.dev](https://colorwars.mateowang.dev)**

You play second by default. You’re blue and the red AI opens in the center. You can force a win with perfect play. Use **Play first** above the board to go for a survival record against the verified second-player AI. Switch back with **Play second**. Changing sides during a round asks before starting over

By default, the AI replies as soon as your move finishes. When it opens, it prepares replies while you think, even with both display switches off. It can still miss a win. Reloading restores the moves actually played, including games started with an older version

**Perfect AI** is off by default and remembers your choice in this browser. Turn it on at any point to make the AI play for the best guaranteed outcome. It takes a win when possible and preserves a draw if it cannot win. It can still lose when you play second. Several moves can have the same outcome, so the AI may take a longer route to win or lose sooner than the longest possible defense

When Perfect AI finds a forced win, it keeps the winning replies for your defenses in memory for that game, including after Undo. It can play a saved reply immediately and look for a shorter win while you think, even with the eval bar off. Reloading clears this working memory. The built-in strategy book remains available

Hard positions can take a long time, especially after you start in the middle of an edge. There is no time limit. Turn **Perfect AI** off while it thinks for an immediate regular reply, or use **Undo** or **New game** to cancel. When you play first the AI already follows a verified winning strategy, so the setting leaves survival games unchanged

**Best move** is off by default. Turn it on to mark one suggested tile with a gold star on your turn. The suggestion follows the best move found so far, including the longest defense the engine can find in a losing position. It works independently of the eval bar and remembers your choice in this browser

**Eval bar** is off by default and remembers your choice in this browser. Positive numbers favor you (blue), negative numbers favor the AI (red) and 0.0 is even. These scores estimate board strength from tile ownership, dots and neighboring squares. A full bar marks a proven win

**M19** means you can force a win within 19 of your turns against any defense. **−M19** means the AI can. The number is the best guarantee found so far and can only decrease on the same board. The starting count includes the winning side’s placement. Following a different strategy can change the outcome

The browser looks up exact opening distances immediately. On other boards, a worker keeps searching while either analysis option is on and the game is waiting for you. A verified strategy supplies an initial count. The worker tries to shorten individual branches, keeping the slowest defense, while it also rules out faster wins from the current board. Depth counts individual moves by both players. This analysis stops when it proves the shortest win, you move, the tab is hidden or you turn both options off. The AI can use completed results for the position you actually play

The evaluator remembers recent positions, including the moves and replies it solved ahead of time. After a move or Undo it reuses the strongest result for that board and continues from the last completed depth if needed. A winning move reduces the guaranteed count by one. A defense can shorten it further. If you choose a different attack, the evaluator checks whether every defense still lets you win next turn before showing an estimate. The browser saves up to 512 played positions and 512 recent continuations locally when you leave the page. A new evaluator version starts a fresh cache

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

## Shortest forced win

The opening eval counts turns by player 2. These are the shortest guaranteed wins against best defense after each first placement, including rotations and reflections

| First placement (row, column, starting at 1) | Player 2 turns |
| --- | ---: |
| (1, 1) | 2 |
| (1, 2) | 5 |
| (1, 3) | 8 |
| (2, 2) | 12 |
| (2, 3) | 19 |
| (3, 3) | 19 |

`npm test` replays the winning strategies in `proofs/opening-mate.json` against every defense. Each two-letter key records the initial placements, with squares labeled a through y in row-major order. The value supplies one choice per new player-2 position in depth-first order. The verifier visits all player-1 replies in row-major order and rejects cycles

`npm run verify:opening` also runs the slower offline check that no faster win exists. It checks each distinct second placement up to symmetry, reusing the verified first-player wins for losing replies to center. The two placements consume one turn each. For the center opening, stopping player 2 from winning in the next 34 individual moves rules out a win in 18 turns. The search uses a 512 MiB cache and can take several minutes. The browser needs only the resulting distances

## Playing strategy and guarantees

- All 25 first moves are covered
- The full strategy certificate has 10,624 nodes
- The compact, independently checked strategy book contains 8,745 distinct positions
- Every possible human response to the prescribed AI moves is covered
- A strictly decreasing integer bound proves termination within 72 total moves, including both opening placements
- The bound is sufficient to prove victory; it is not a claim that 72 is the fastest possible forced win

This is a solved starting game and a complete winning policy for player 2. It is not a tablebase of every arbitrary 5×5 board. In the Python solver, imported positions outside the policy are searched separately and can return `UNKNOWN` when their resource limit is reached. `UNKNOWN` never means a draw or an optimal move

## When the website plays first

The red AI opens in the center. For each reply, `web/first.mjs` orients the board according to the human’s first placement and looks up the position in the original strategy books. The orientation stays fixed throughout the game

After a short pause on your turn, the worker spends up to about one second preparing replies in small batches. It shares the evaluator’s search tables and checks the resulting boards up to 12 individual moves deep. Preparation stops when you move or hide the tab. A completed win or longest defense for the matching board is available immediately. The AI sticks with a verified winning strategy when it has one in the original books, so it can still finish the game if you play quickly

Without a solved reply or a book move, the AI runs its instant search up to 12 individual moves deep with a budget of 12,000 positions. It uses alpha-beta pruning and evaluates territory, charge and neighboring tiles. If the budget runs out, it keeps the best move from the last completed depth. A deeper completed estimate from the worker can replace that estimate. A proven win takes priority

With **Perfect AI** on, the first player skips the estimated reply. It uses a completed mate search from this session, a verified strategy, or a move proved optimal by eliminating alternatives. On uncovered boards a dedicated worker runs `web/exact.mjs` until it has a proof. The search advances both proof-number search and exhaustive minimax, treating infinite play as a draw. A proven winning line must keep getting shorter after each pair of moves. A failed proof download leaves the worker available. If the worker fails, the game undoes the pending move so you can retry

In each additional proof, `start` is a row-major move history using `a` through `y`. `win` reports whether the side to move can force victory. `choices` contains one letter per newly visited winning position in depth-first order. The checker reconstructs every reply to each winning move, rejects cycles and verifies all terminal outcomes. The browser downloads the resulting index for diagonal or middle-of-edge placements during analysis or perfect play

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
