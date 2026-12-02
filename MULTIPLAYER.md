# Multiplayer investigation — opening positions not yet solved

The three- and four-player modes are **not fully solved** by this branch. The starting-position searches below remain incomplete. The verified results should not be presented as perfect multiplayer AIs or a complete equilibrium classification

## What is proved from an empty board

Both modes use a 7×7 board, initial threes, orthogonal explosion waves and elimination with skipped turns

These rules were checked live in [JindoBlu’s app](https://apps.apple.com/us/app/1-2-3-4-player-games/id1635978552), version 3.5.1 (build 2593), using both local multiplayer modes. [The fixture](fixtures/live-multiplayer-3.5.1.json) records the move histories and all 49 squares before and after each test

- **Three players.** The overlapping chain reaction matched the repeated-pulse model on every square. Clearing each square once differs at four squares. Subtracting four differs at five
- **Four players.** The first player’s center explosion captured both adjacent starting piles. Both players were skipped and the fourth player took the next turn. Tapping an opponent’s pile before the explosion left the board and turn intact

- Three players: players 1 and 2 cannot guarantee their own victory against coordinated opponents. Player 3 wins in at least one subgame-perfect equilibrium
- Four players: players 1, 2 and 3 cannot guarantee their own victory against coordinated opponents. Player 4 wins in at least one subgame-perfect equilibrium

Each denial also proves there is a subgame-perfect equilibrium in which somebody else wins, assuming players prefer their own win and are indifferent among all other outcomes. So if anybody wins in every equilibrium, it can only be player 3 in the three-player game or player 4 in the four-player game. Whether either does remains unresolved

In three-player mode, one equilibrium starts with placements at `(1, 1)` and `(0, 0)` in zero-based row and column coordinates. From that position, player 3 can force a win within 20 further moves. The opening certificate also verifies a losing equilibrium continuation for player 1 after every first placement and for player 2 after all 48 replies to `(1, 1)`. The verifier builds these continuations from checked coalition strategies, so either earlier player would still lose by deviating. See `proofs/multiplayer/3-last-player-equilibrium-opening.json`

In four-player mode, one equilibrium starts with placements at `(0, 1)`, `(1, 1)` and `(0, 0)`. Player 4 can force a win within 33 further moves. The opening certificate uses the same check for player 1, the all-pairs elimination proof for player 2, and a losing equilibrium continuation for player 3 after all 47 replies to the first two placements. See `proofs/multiplayer/4-last-player-equilibrium-opening.json`

Player 1 also cannot guarantee that a particular rival wins against arbitrary play. Whatever square player 1 chooses, the other players can reserve a neighboring square for that rival. The rival places there and is eliminated when player 1 makes their only legal first burst. The verifier checks all 98 opening-square and rival pairs in three-player mode and all 147 in four-player mode. Whether player 1 can select among equilibrium winners by choosing an opening square remains open

The implication uses the finite rank of the checked coalition strategy. For each subgame reached by the strategy, choose equilibrium continuations by induction on that rank. Outside the coalition, every move admits a coalition-winning continuation. Inside the coalition, start with its certified move and switch to an alternative only if its continuation wins for the mover, who is also in the coalition. Fill the other subgames with any equilibrium. Such equilibria exist by [Brihaye et al., Theorem 2.1](https://lmcs.episciences.org/790/pdf), since preferring a faster own win refines the win-only preference. The resulting equilibrium winner belongs to the coalition, though the proof does not identify that winner

The three-player denial proofs contain 4,553 and 8,422 checked nodes. The four-player proofs contain 5,194, 3,338 and 4,825 checked nodes

The search uses exact proof-number search with full state keys, square symmetries, explicit coalition membership, turn skipping and depth-indexed transpositions. Resource limits return `UNKNOWN`; they never become losses or draws. Individual runs explored up to roughly 13 million logical nodes without completing the equilibrium classification

The player-3 four-player denial is verified from the empty board with a bound of 258 plies, including the first two placements. Its certificate is `proofs/multiplayer/4-deny-3.json`

In four-player mode, after **any** first and second placements, the other three players can eliminate player 2 in at most **six more moves**, including the remaining placements. The opening certificate stores 480 plans across the ten symmetry classes of the first placement. The verifier rotates or reflects the plans and replays all 2,352 actual opening pairs, checking that every later player 2 turn in a plan has only the prescribed legal move

This gives a losing equilibrium continuation for player 2 after every opening pair. The first moment of elimination is enough: player 2 can never return, and a profitable change by a player in the opposing coalition can only make that player win. The finite-rank argument above then gives an equilibrium in which player 2 loses. The certificate is `proofs/multiplayer/4-deny-2-openings.json`

## Fixed openings that reduce to two survivors

The solver can follow compulsory turns after each final placement and search once for equivalent duels. It compares the two surviving roles, pile heights, turn, and board symmetries. It replays every translated proof in the actual opening, including the compulsory turns and each legal final placement

For four players, the fixed placements 24, 17, and 31 leave eight tactical denials and 11 distinct duels covering the other 38 legal last placements. The two earlier piles are removed in the first burst, so the surviving duel has more symmetry than the four-player placement order

```sh
python3 duel_openings.py 4 24 17 31 --directory search/center-duels --seconds 30
```

The search keeps a checkpoint for each duel. `PROVEN_FROM_PREFIX` means the last player can force victory after the specified earlier placements. `ROOT_DENIED` means a checked strategy from the empty board denies the last player a win. Uncovered placements leave the result `UNKNOWN`

## Extended opening searches

Five further exact searches made 183,484,416 recursive visits in total without producing a new opening certificate. Visits include repeated states; this is not a count of distinct positions or a proof of impossibility

| Players | Query | Maximum remaining plies | Time limit | Recursive visits | Result |
| --- | --- | ---: | ---: | ---: | --- |
| 3 | Others deny player 3 | 128 | 600 seconds | 36,771,840 | UNKNOWN |
| 3 | Player 3 forces a win | 128 | 600 seconds | 35,791,872 | UNKNOWN |
| 3 | Either side of the player-3 query | 256 | 480 seconds | 32,375,808 | UNKNOWN |
| 4 | Others deny player 3 | 256 | 480 seconds | 40,231,936 | UNKNOWN |
| 4 | Others deny player 4 | 256 | 480 seconds | 38,312,960 | UNKNOWN |

The first two used `--method dfpn --table-bits 22`; the others used 21 table bits, with `--bidirectional` on the third query. No timeout was converted into a winning, losing or drawn outcome. The remaining starting positions require further proof work; this release does not resolve them

## A proven three-player kingmaker position

After the legal history in `proofs/multiplayer/kingmaker-3.json`, player 1 has four legal moves and cannot win under the stated perfect-play preference: winning is better than losing, and all other players winning are tied

All coordinates below are zero-based

- `(3, 0)` makes player 3 the winner under perfect responses
- `(2, 0)`, `(3, 4)` or `(4, 3)` makes player 2 the winner under perfect responses

This is an exact, terminal-backed proof involving ten reachable certificate nodes. There is no evaluation function and no unknown horizon leaf in the reported result

```sh
python3 multiplayer.py --case kingmaker-3
```

The chosen square `(3, 0)` leaves player 2 with only one legal move; player 3 can then win immediately. The other three choices let player 2 win immediately

## A proven kingmaker position in a four-player game

The legal history in `proofs/multiplayer/kingmaker-4.json` begins as a four-player game. By the reported position, player 4 has been eliminated, and player 1 chooses between the remaining winners

- `(0, 0)` makes player 3 the winner under perfect responses
- `(0, 2)`, `(1, 0)`, `(1, 1)` or `(2, 0)` makes player 2 the winner under perfect responses

Player 1 cannot win from this position under perfect responses. This proof has sixteen reachable certificate nodes

```sh
python3 multiplayer.py --case kingmaker-4
```

These are reachable examples, not claims that their preceding moves were all optimal. They do not establish a kingmaker at the empty-board starting position

## Verify every reported result

```sh
make test
python3 verify_multiplayer.py
```

The Python game engine independently replays the native coalition certificates. A second Python backward-induction verifier checks the kingmaker certificates, including every legal action of a losing player and the immediate winning replies of opponents

`fixtures/iphone-three-wave.json` checks a recorded three-player reaction involving eighteen changed cells. Two-player projection tests also check the generalized transition against the previously verified engine

## Continue the unfinished searches

```sh
python3 multiplayer.py --players 3 --target 3 --seconds 90 --depth 160 --max-nodes 15000000 --certificate three-force-3.json
python3 multiplayer.py --players 3 --target 3 --deny --seconds 90 --depth 160 --max-nodes 15000000 --certificate three-deny-3.json
python3 multiplayer.py --players 4 --target 3 --deny --seconds 90 --depth 160 --max-nodes 15000000 --certificate four-deny-3.json
python3 multiplayer.py --players 4 --target 4 --deny --seconds 90 --depth 160 --max-nodes 15000000 --certificate four-deny-4.json
```

`--target p` asks whether player p can force their own win against every action of the others. `--deny` instead asks whether the others can force any winner except p

The bounded-memory depth-first solver keeps exact state keys and reuses proven depth bounds. Its cache can evict entries without changing the answer. Both one-sided and bidirectional searches are checked against exhaustive small-board game trees

```sh
python3 multiplayer.py --players 3 --target 3 --method dfpn --bidirectional --seconds 600 --depth 256 --table-bits 21 --certificate three-last-player.json
```

In bidirectional mode, `PROVEN` means the requested coalition can force its goal; `OPPONENT_PROVEN` means its complement can force the opposite outcome. Both require a terminal-backed strategy certificate, independently replayed when `--certificate` is supplied. A horizon cutoff remains `UNKNOWN` in either direction. The `bounded_disproof` field of a one-sided search is only a finite-horizon result and does not prove that the player can never win

An experimental equilibrium-existence search handles the stronger selfish-play question, preserving ties rather than assigning an arbitrary preferred opponent

```sh
python3 multiplayer.py --players 3 --target 2 --equilibrium --seconds 90 --depth 128 --max-nodes 15000000 --certificate three-equilibrium-2.json
```

Its positive certificates check an AND/OR formulation of backward induction: a player takes an available own win; choosing another winner requires non-own-winning continuations for every alternative. Lemma-assisted searches can use independently checked coalition reachability proofs as sufficient evidence that some equilibrium outcome belongs to the coalition. The initial-position equilibrium searches have not returned a complete solution

## Source observations and limits

- [Three-player iPhone recording](https://www.youtube.com/watch?v=mauyMCCxIWo): 7×7 board; the recorded transition at 7:51–7:57 is saved as a fixture
- [Four-player app recording](https://www.youtube.com/watch?v=iFP8EfPjGkc&t=160s): four-player selection and 7×7 board, then skipped eliminated players
- [Research on subgame-perfect equilibria in reachability games](https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.CONCUR.2019.13): relevant background for separating individual guarantees, coordinated opponents and equilibrium outcomes

The app observations are historical recordings, not a live verification of its latest release. All mathematical claims in this branch refer to the explicit transition rules in `multiplayer.py`

## Resumable opening decomposition

`opening_search.py` separates the initial placements into 315 square-symmetry classes for the first two players, or 13,923 classes for the first three. A verified opposing-coalition win from any one such opening is enough to deny the last-placing player's guarantee from the empty board. Proving that last player wins requires covering every class

```sh
make native/batch
python3 opening_search.py --players 3 --target 3 --directory ../opening-runs/three-last --seconds 3600
python3 opening_search.py --players 4 --target 3 --directory ../opening-runs/four-third --seconds 3600
python3 opening_search.py --players 4 --target 4 --directory ../opening-runs/four-last --seconds 3600
```

Repeating a command resumes its saved cache, completed jobs and queue position. Checkpoints are written atomically and reject a different executable, rule configuration or opening manifest. Keep the executable used to create a checkpoint if rebuilding the code; `--executable` selects that preserved copy. Each completed result is replayed by the Python verifier before it is recorded as verified

The separate `safety.py` verifier can also check a closed strategy that prevents a target from winning without assuming that the other players eventually finish the game. It accepts explicit cycles and the invariant that an eliminated player cannot return. Its result distinguishes a proof of termination from a strategy that only prevents the target's victory

## Retained-cache search

The `retained` method keeps all visited search entries up to the chosen capacity, reuses equivalent endgames after player elimination and writes resumable checkpoints. It returns `PROVEN` only after replaying a target's forced-win proof, or `DENIED` only after replaying a strategy that prevents that target from winning. A denial can end at an eliminated target without claiming which survivor eventually wins

```sh
make native/retained
python3 multiplayer.py --players 3 --target 3 --method retained --cache-directory ../retained-three --seconds 600 --depth 256 --table-bits 23
python3 multiplayer.py --players 4 --target 4 --method retained --cache-directory ../retained-four --seconds 600 --depth 256 --table-bits 23
```

Repeat the same command to resume. Increase `--table-bits` if the cache reaches its entry limit. The saved cache is bound to its executable, starting position, player configuration and depth; unrelated caches are rejected. Successful certificates are written to `proof.json` inside the cache directory and checked independently by Python before the command reports its result

The solver also accepts `--import-cache` with an existing opening-batch `checkpoint.bin` and `--import-executable` with the exact batch executable that produced it. Imported completed proofs remain valid; unresolved estimates from the older terminal-only objective are reopened as necessary for elimination-based denial

### Reuse checked endgames across player counts

Add `--seed-endgames` to a retained search for the last player. The solver transfers the published coalition proofs into equivalent endgames with renamed colors, including three-player positions embedded in a four-player game after an elimination

```sh
python3 multiplayer.py --players 4 --target 4 --method retained --seed-endgames --cache-directory ../seeded-four --seconds 600 --depth 256 --table-bits 23
```

The transfer preserves the cyclic order of surviving players and never removes a live player. Before starting the native search, Python checks the original strategy ranks and replays every transferred strategy edge in the destination game. The current published proofs supply 843 checked three-player endgames and 2,052 four-player endgames. Completed search certificates are still independently replayed from the requested starting position

These reusable endgames improve the search tools; they do not resolve either remaining starting-position question

### Exact chain reaction reduction

All explosions in a wave occupy one checkerboard parity, and all affected neighbors occupy the other. Sources therefore cannot change another source's count during the same wave. If a neighbor starts with `c` pieces and receives `k` increments, the next wave contains `max(0, k - max(0, 3 - c))` copies of that neighbor. The native solver stores the multiplicity and clears each source once. This preserves both the duplicate pulses and the board after each wave, including the point where the game tests for a winner

This also gives the reason rotations and reflections preserve the reaction. The search keeps the same canonical keys and chooses their orientation by comparing cells until the first difference, then packs only that orientation

The Python verifier uses arbitrary-precision pulse counts and preserves the full board after the final wave. Native search can settle a victory early. A cell emitting `r` pulses gives each neighbor at least `r - 3` pulses in the next wave. In a 7×7 board, 34 pulses guarantee that every square will be reached along a shortest path, so all remaining opponents will be eliminated. The same bound keeps the native counts within a byte for every supported board size

Each move finishes after finitely many waves. An infinite reaction would have a cell that fires infinitely often. Every neighbor would then fire infinitely often or accumulate enough pulses to fire, so connectivity would force the reaction to reach every cell. The victory check ends the reaction when the last opposing cell is captured

### A winner in every equilibrium must be able to force their own win

With win-only preferences, an individual forced win gives that player a winning deviation whenever an equilibrium would make them lose. Conversely, build the set of positions where that player can force a win, starting with their terminal wins. Add their turns with any successor in the set and other turns with every successor in the set. In the remaining positions, the player cannot move into the winning set and the others can stay outside it

Choose a subgame-perfect equilibrium in the game restricted to those remaining positions. If someone steps into the winning set, follow an equilibrium there, where the designated player always wins. No other player can benefit from moving into that set, and the designated player cannot reach it by deviating. This gives an equilibrium where the designated player loses or play continues without a winner. The existence of the restricted-game equilibrium follows from the reachability-game result of [Brihaye et al., Theorem 2.1](https://lmcs.episciences.org/790/pdf)

A closed safety certificate can therefore rule out a winner in every equilibrium even when its strategy can repeat a position. A forced-win certificate or a closed safety certificate would settle who always wins. Finding all possible equilibrium outcomes still requires checking which other players can win and whether a draw is possible

### Check equilibria when board positions repeat

The explicit graph solver follows the reachable positions and reports which outcomes are possible, excluded, or still unknown under win-only preferences. Outcome 0 is an infinite game. It appears under `possible` only when the solver finds a closed draw continuation and checks that no player can improve by deviating

The solver tests off-path responses as well as play along the chosen strategy. For each outcome it removes positions where the mover can insist on their own win, then removes positions without a continuation that keeps the same outcome and reaches the claimed winner or repeats indefinitely. This is the [Remove-Adjust procedure for Boolean payoffs](https://arxiv.org/abs/1806.05544) specialized to terminal-win games. A profitable departure must end in a win in finitely many moves, so checking finite departures suffices here

```sh
python3 equilibrium_graph.py --players 3 --max-states 100000 --seconds 15 --certificate three-arena.json
python3 equilibrium_graph.py --players 3 --verify three-arena.json
```

The verifier replays every recorded edge and checks every expanded legal move list. When expansion reaches a limit, the solver checks its conclusions both with the omitted states available as possible outcomes and with those states unavailable as proof support. Any gap appears under `unknown`. The starting positions still have unresolved outcomes
