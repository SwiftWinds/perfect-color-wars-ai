"""Exact outcome proofs. UNKNOWN is deliberately distinct from DRAW.

The transition follows recorded JindoBlu ordered waves and stops after a winning wave.
A wave has one checkerboard parity, so its explosions commute with each other.
"""

from collections import deque
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
import argparse
import heapq
import json
import subprocess
import time


class Outcome(str, Enum):
    WIN = "WIN"
    LOSS = "LOSS"
    DRAW = "DRAW"
    UNKNOWN = "UNKNOWN"


@dataclass(frozen=True)
class Position:
    # Positive cells belong to the player to move, irrespective of player number.
    board: tuple[int, ...] = (0,) * 25
    phase: int = 0

    def __post_init__(self):
        if len(self.board) != 25 or self.phase not in (0, 1, 2):
            raise ValueError("Expected a 5x5 board and phase 0, 1, or 2")
        if any(type(v) is not int for v in self.board):
            raise ValueError("Cell values must be integers")
        if any(abs(v) > 3 for v in self.board) and self.moves():
            raise ValueError("Nonterminal cells must be stable (absolute value <= 3)")

    @classmethod
    def from_game(cls, game):
        sign = 1 if game.is_player_1_turn() else -1
        return cls(tuple(v * sign for v in game._board), min(game.turn_count, 2))

    def moves(self):
        if self.phase == 2 and (
            not any(v > 0 for v in self.board) or not any(v < 0 for v in self.board)
        ):
            return ()
        return tuple(
            i for i, v in enumerate(self.board) if (v == 0 if self.phase < 2 else v > 0)
        )

    def play(self, move):
        if move not in self.moves():
            raise ValueError("Illegal move")
        board = list(self.board)
        phase = min(2, self.phase + 1)
        if self.phase < 2:
            board[move] = 3
        else:
            board[move] += 1
            wave = [move] if board[move] >= 4 else []
            enemies = sum(v < 0 for v in board)
            while wave:
                next_wave = []
                for i in wave:
                    for j in NEIGHBORS[i]:
                        enemies -= board[j] < 0
                        board[j] = abs(board[j]) + 1
                        if board[j] >= 4:
                            next_wave.append(j)
                    board[i] = 0
                if not enemies:
                    break
                wave = next_wave
        return Position(tuple(-v for v in board), phase)


NEIGHBORS = tuple(
    tuple(
        j
        for ok, j in (
            (i >= 5, i - 5),
            (i < 20, i + 5),
            (i % 5 != 0, i - 1),
            (i % 5 != 4, i + 1),
        )
        if ok
    )
    for i in range(25)
)


@dataclass(frozen=True)
class Result:
    outcome: Outcome
    move: int | None
    depth: int
    nodes: int
    seconds: float
    method: str = "alpha-beta"
    plies_bound: int | None = None


class UnsolvedPosition(RuntimeError):
    pass


def solve(position, seconds=10, max_depth=100, table_bits=20, use_book=True):
    """Use the verified strategy, otherwise search without a heuristic.

    A search limit returns UNKNOWN, not a guess. The book covers every game
    in which the second player follows its winning policy from the start.
    """
    if seconds <= 0 or not 1 <= max_depth <= 1000 or not 10 <= table_bits <= 25:
        raise ValueError("Invalid search limits")
    if not position.moves():
        return Result(Outcome.LOSS, None, 0, 1, 0)
    if use_book:
        from book import lookup

        started = time.monotonic()
        entry = lookup(position)
        if entry is not None:
            score, move, rank = entry
            return Result(
                Outcome.WIN if score == 1 else Outcome.LOSS,
                move,
                0,
                0,
                time.monotonic() - started,
                "verified-book",
                rank,
            )
    executable = Path(__file__).with_name("native") / "solver"
    if not executable.exists():
        return _python_solve(position, seconds, max_depth)
    payload = f"{position.phase} " + " ".join(map(str, position.board)) + "\n"
    run = subprocess.run(
        [str(executable), str(seconds), str(max_depth), str(table_bits)],
        input=payload,
        text=True,
        capture_output=True,
        check=True,
        timeout=seconds + 10,
    )
    data = json.loads(run.stdout)
    return Result(
        Outcome(data["outcome"]),
        None if data["move"] < 0 else data["move"],
        data["depth"],
        data["nodes"],
        data["seconds"],
    )


def solve_proof_number(
    position,
    seconds=10,
    max_depth=128,
    max_nodes=1_000_000,
    opponent=False,
    certificate=None,
):
    """Prove a strategy tree for one side. An exhausted search is UNKNOWN.

    opponent=False proves the current player wins; True proves that player loses.
    The finite tree may reject cyclic branches but never labels them losses/draws.
    """
    if seconds <= 0 or not 1 <= max_depth <= 1000 or max_nodes < 26:
        raise ValueError("Invalid search limits")
    executable = Path(__file__).with_name("native") / "proof_number"
    if not executable.exists():
        raise FileNotFoundError("Run make native/proof_number first")
    command = [
        str(executable),
        str(seconds),
        str(int(opponent)),
        str(max_depth),
        str(max_nodes),
    ]
    if certificate is not None:
        command.append(str(certificate))
    payload = f"{position.phase} " + " ".join(map(str, position.board)) + "\n"
    run = subprocess.run(
        command,
        input=payload,
        text=True,
        capture_output=True,
        check=True,
        timeout=seconds + 10,
    )
    return json.loads(run.stdout)


def verify_certificate(position, certificate, opponent=False):
    """Replay every required branch with the mutable game, independently of C++."""
    from game import Game

    game = Game()
    game.turn_count = position.phase
    sign = 1 if game.is_player_1_turn() else -1
    for i, value in enumerate(position.board):
        game._set(i, value * sign, track=False)
    visited = 0

    def verify(node, depth):
        nonlocal visited
        visited += 1
        legal = game.possible_next_moves()
        claimant_turn = (depth % 2 == 0) != opponent
        children = node["children"]
        if not legal:
            if claimant_turn or children:
                raise ValueError("Certificate ends at a loss for its claimant")
            return
        choices = [child["move"] for child in children]
        if claimant_turn:
            if len(choices) != 1 or choices[0] not in legal:
                raise ValueError("Missing or illegal claimant choice")
        elif len(choices) != len(legal) or set(choices) != set(legal):
            raise ValueError("Certificate omits an opponent reply")
        for child in children:
            game.play(child["move"])
            try:
                verify(child, depth + 1)
            finally:
                game.unplay()

    if "nodes" in certificate:
        contexts, completed, visiting = {}, set(), set()

        def verify_dag(identifier, depth):
            identifier = str(identifier)
            context = Position.from_game(game), depth % 2
            if identifier in contexts and contexts[identifier] != context:
                raise ValueError("Certificate reuses a node for a different position")
            contexts[identifier] = context
            if identifier in visiting:
                raise ValueError("Cyclic proof is not a finite winning strategy")
            if identifier in completed:
                return
            visiting.add(identifier)
            children = certificate["nodes"][identifier]["children"]
            legal = game.possible_next_moves()
            claimant_turn = (depth % 2 == 0) != opponent
            if not legal:
                if claimant_turn or children:
                    raise ValueError("Certificate ends at a claimant loss")
            else:
                choices = [c["move"] for c in children]
                if claimant_turn:
                    if len(choices) != 1 or choices[0] not in legal:
                        raise ValueError("Missing or illegal claimant choice")
                elif len(choices) != len(legal) or set(choices) != set(legal):
                    raise ValueError("Certificate omits an opponent reply")
                for child in children:
                    game.play(child["move"])
                    try:
                        verify_dag(child["id"], depth + 1)
                    finally:
                        game.unplay()
            visiting.remove(identifier)
            completed.add(identifier)

        verify_dag(certificate["root"], 0)
        return len(completed)

    if certificate["move"] != -1:
        raise ValueError("Certificate root must have move -1")
    verify(certificate, 0)
    return visited


def _python_solve(position, seconds, max_depth):
    start = time.monotonic()
    nodes = 0
    table = {}

    def visit(p, depth):
        nonlocal nodes
        nodes += 1
        if nodes % 256 == 0 and time.monotonic() - start >= seconds:
            raise TimeoutError
        legal = p.moves()
        if not legal:
            return -1, None
        if not depth:
            return 0, None
        key = p, depth
        if key in table:
            return table[key]
        best, move = -2, None
        for m in legal:
            value = -visit(p.play(m), depth - 1)[0]
            if value > best:
                best, move = value, m
            if best == 1:
                break
        # Only completed nodes enter the table; interrupted work never becomes proof.
        if len(table) < 200_000:
            table[key] = best, move
        return best, move

    value, move, completed = 0, None, 0
    for depth in range(1, max_depth + 1):
        try:
            value, move = visit(position, depth)
        except TimeoutError:
            break
        completed = depth
        if value:
            break
    return Result(
        Outcome.WIN if value == 1 else Outcome.LOSS if value == -1 else Outcome.UNKNOWN,
        move,
        completed,
        nodes,
        time.monotonic() - start,
    )


def retrograde(root, successors, max_states=100_000):
    """Solve a finite alternating graph, including cycles, by attractor analysis.

    successors(state) returns (move, child) pairs. No successors means loss.
    Only a completely expanded graph may label unresolved states DRAW.
    Returns {state: (outcome, optimal_move, plies_to_end_or_None)}.
    Raises UnsolvedPosition if the reachable graph exceeds the resource limit.
    """
    if max_states < 1:
        raise ValueError("max_states must be positive")
    edges, parents = {}, {root: []}
    pending = deque([root])
    while pending:
        state = pending.popleft()
        edges[state] = tuple(successors(state))
        for move, child in edges[state]:
            if child not in parents:
                if len(parents) >= max_states:
                    raise UnsolvedPosition(
                        f"Reachable graph exceeds {max_states} states; outcome UNKNOWN"
                    )
                parents[child] = []
                pending.append(child)
            parents[child].append((state, move))
    remaining = {s: len(es) for s, es in edges.items()}
    results = {}
    ready, serial = [], 0
    longest = {s: (0, None) for s in edges}
    for s, es in edges.items():
        if not es:
            results[s] = Outcome.LOSS, None, 0
            heapq.heappush(ready, (0, serial, s))
            serial += 1
    while ready:
        distance, _, child = heapq.heappop(ready)
        outcome = results[child][0]
        for parent, move in parents[child]:
            if parent in results:
                continue
            if outcome == Outcome.LOSS:
                results[parent] = Outcome.WIN, move, distance + 1
            else:
                remaining[parent] -= 1
                if distance + 1 > longest[parent][0]:
                    longest[parent] = distance + 1, move
                if remaining[parent]:
                    continue
                dist, choice = longest[parent]
                results[parent] = Outcome.LOSS, choice, dist
            heapq.heappush(ready, (results[parent][2], serial, parent))
            serial += 1
    draws = set(edges) - set(results)
    for state in draws:
        choice = next(move for move, child in edges[state] if child in draws)
        results[state] = Outcome.DRAW, choice, None
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "moves", nargs="?", default="", help="Move history, a-y (row-major)"
    )
    parser.add_argument("--seconds", type=float, default=10)
    parser.add_argument("--depth", type=int, default=100)
    parser.add_argument("--proof-number", action="store_true")
    parser.add_argument(
        "--opponent", action="store_true", help="Prove the player to move loses"
    )
    parser.add_argument("--certificate", type=Path)
    parser.add_argument("--max-nodes", type=int, default=1_000_000)
    parser.add_argument(
        "--graph", action="store_true", help="Exhaustive cyclic-graph solver"
    )
    parser.add_argument("--max-states", type=int, default=100_000)
    args = parser.parse_args()
    p = Position()
    for c in args.moves:
        p = p.play(ord(c) - ord("a"))
    if args.proof_number:
        result = solve_proof_number(
            p, args.seconds, args.depth, args.max_nodes, args.opponent, args.certificate
        )
        if args.certificate and result["outcome"] != Outcome.UNKNOWN:
            proof = json.loads(args.certificate.read_text())
            result["verified_nodes"] = verify_certificate(p, proof, args.opponent)
        print(json.dumps(result))
        return 2 if result["outcome"] == Outcome.UNKNOWN else 0
    if args.graph:
        try:
            answer = retrograde(
                p, lambda s: ((m, s.play(m)) for m in s.moves()), args.max_states
            )
            outcome, move, distance = answer[p]
            print(
                json.dumps(
                    dict(
                        outcome=outcome,
                        move=move,
                        distance=distance,
                        states=len(answer),
                    )
                )
            )
        except UnsolvedPosition as error:
            print(json.dumps(dict(outcome=Outcome.UNKNOWN, reason=str(error))))
            return 2
    else:
        result = solve(p, args.seconds, args.depth)
        print(json.dumps(result.__dict__))
        return 2 if result.outcome == Outcome.UNKNOWN else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
