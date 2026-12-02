import random
import subprocess
import unittest
import json
import tempfile
from functools import lru_cache
from pathlib import Path

from game import Game, GameOverException
from solver import (
    Outcome,
    Position,
    UnsolvedPosition,
    retrograde,
    solve,
    _python_solve,
    solve_proof_number,
    verify_certificate,
)


class GameTests(unittest.TestCase):
    def test_legal_moves_are_not_invalidated_by_undo(self):
        g = Game()
        for m in [
            19,
            8,
            19,
            8,
            24,
            7,
            14,
            9,
            18,
            9,
            24,
            3,
            14,
            3,
            18,
            9,
            24,
            13,
            18,
            9,
            18,
            4,
            19,
            7,
            24,
            3,
            18,
            4,
            14,
        ]:
            g.play(m)
        expected = set(g.possible_next_moves())
        visited = []
        for m in g.possible_next_moves():
            visited.append(m)
            g.play(m)
            g.unplay()
        self.assertEqual(set(visited), expected)
        self.assertEqual(len(visited), len(expected))

    def test_recorded_iphone_reaction(self):
        fixture = json.loads(Path("fixtures/iphone-wave.json").read_text())
        game = Game()
        game.turn_count = 2
        for i, v in enumerate(fixture["before"]):
            game._set(i, v, track=False)
        game.play(fixture["move"])
        self.assertFalse(game.possible_next_moves())
        self.assertEqual(
            [min(abs(v), 4) for v in game._board], fixture["after_display"]
        )
        game.unplay()
        self.assertEqual(game._board, fixture["before"])

    def test_undo_empty_and_terminal_guard(self):
        g = Game()
        with self.assertRaises(ValueError):
            g.unplay()
        for m in [0, 1, 0]:
            g.play(m)
        self.assertFalse(g.possible_next_moves())
        with self.assertRaises(GameOverException):
            g.play(5)
        self.assertEqual(g.turn_count, 3)
        g.unplay()
        self.assertEqual(g._board[:2], [3, -3])

    def test_reference_engine_random_games_and_all_children(self):
        # The immutable solver must match the mutable game, including captures,
        # terminal positions, signs, all sibling branches, undo and reset.
        rng = random.Random(913)
        transitions = 0
        for _ in range(30):
            g = Game()
            for _ in range(70):
                p = Position.from_game(g)
                legal = g.possible_next_moves()
                self.assertEqual(set(legal), set(p.moves()))
                for move in legal:
                    before = tuple(g._board), g.turn_count
                    child = p.play(move)
                    g.play(move)
                    self.assertEqual(Position.from_game(g), child)
                    g.unplay()
                    self.assertEqual((tuple(g._board), g.turn_count), before)
                    transitions += 1
                if not legal:
                    break
                g.play(rng.choice(legal))
            g.reset()
            self.assertEqual(Position.from_game(g), Position())
        self.assertGreater(transitions, 5000)


class ProofTests(unittest.TestCase):
    def test_opening_is_unknown_not_a_draw(self):
        result = solve(Position(), seconds=5, max_depth=2, use_book=False)
        self.assertEqual(result.outcome, Outcome.UNKNOWN)

    def test_win_for_either_color(self):
        for history in ([0, 1], [24, 23]):
            g = Game()
            for m in history:
                g.play(m)
            result = solve(Position.from_game(g), max_depth=1)
            self.assertEqual(result.outcome, Outcome.WIN)
            self.assertFalse(Position.from_game(g).play(result.move).moves())
        g = Game()
        for m in [0, 24, 0, 24, 5]:
            g.play(m)
        self.assertFalse(g.is_player_1_turn())
        self.assertEqual(Position.from_game(g).board, tuple(-v for v in g._board))

    def test_native_transitions_and_proofs_against_independent_minimax(self):
        exe = Path("native/solver")
        if not exe.exists():
            self.skipTest("run make first")
        rng = random.Random(51)

        @lru_cache(None)
        def oracle(p, d):
            if not p.moves():
                return -1
            if not d:
                return 0
            return max(-oracle(p.play(m), d - 1) for m in p.moves())

        checked = 0
        for _ in range(20):
            p = Position()
            for _ in range(rng.randrange(3, 35)):
                if not p.moves():
                    break
                p = p.play(rng.choice(p.moves()))
            if not p.moves():
                continue
            payload = f"{p.phase} " + " ".join(map(str, p.board)) + "\n"
            run = subprocess.run(
                [str(exe), "5", "4", "10", "children"],
                input=payload,
                text=True,
                capture_output=True,
                check=True,
            )
            children = {}
            for line in run.stdout.splitlines():
                m, phase, *values = map(int, line.split())
                children[m] = Position(tuple(values), phase)
            self.assertEqual(children, {m: p.play(m) for m in p.moves()})
            for depth in (1, 2, 3, 4):
                expected = oracle(p, depth)
                result = solve(
                    p, seconds=5, max_depth=depth, table_bits=10, use_book=False
                )
                if result.outcome == Outcome.WIN:
                    self.assertEqual(expected, 1)
                    self.assertEqual(oracle(p.play(result.move), depth - 1), -1)
                elif result.outcome == Outcome.LOSS:
                    self.assertEqual(expected, -1)
                else:
                    self.assertEqual(expected, 0)
            checked += 1
        self.assertGreater(checked, 5)

    def test_strategy_certificates_and_missing_reply_rejection(self):
        if not Path("native/proof_number").exists():
            self.skipTest("run make first")
        for history, opponent in (([0], False), ([0, 6], True), ([6], False)):
            p = Position()
            for move in history:
                p = p.play(move)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "proof.json"
                result = solve_proof_number(
                    p, seconds=5, max_nodes=200_000, opponent=opponent, certificate=path
                )
                self.assertEqual(result["outcome"], "LOSS" if opponent else "WIN")
                proof = json.loads(path.read_text())
                self.assertGreater(verify_certificate(p, proof, opponent), 1)
                # An incomplete strategy is never accepted as a proof.
                if "nodes" in proof:
                    proof["nodes"][str(proof["root"])]["children"] = []
                else:
                    proof["children"] = []
                with self.assertRaises(ValueError):
                    verify_certificate(p, proof, opponent)

    def test_python_fallback(self):
        p = Position().play(0).play(1)
        self.assertEqual(_python_solve(p, 2, 2).outcome, Outcome.WIN)

    def test_graph_cycles_are_draws_only_after_complete_expansion(self):
        graph = {"a": [("ab", "b")], "b": [("ba", "a")]}
        result = retrograde("a", graph.__getitem__)
        self.assertEqual(result["a"], (Outcome.DRAW, "ab", None))
        self.assertEqual(result["b"], (Outcome.DRAW, "ba", None))
        with self.assertRaises(UnsolvedPosition):
            retrograde("a", graph.__getitem__, 1)

    def test_graph_forced_win_escape_and_longest_loss(self):
        graph = {"a": [("loop", "a"), ("win", "b")], "b": []}
        self.assertEqual(
            retrograde("a", graph.__getitem__)["a"], (Outcome.WIN, "win", 1)
        )
        graph = {
            "a": [("short", "b"), ("long", "c")],
            "b": [("end", "z")],
            "c": [("next", "d")],
            "d": [("next", "e")],
            "e": [("end", "z")],
            "z": [],
        }
        self.assertEqual(
            retrograde("a", graph.__getitem__)["a"], (Outcome.LOSS, "long", 4)
        )


if __name__ == "__main__":
    unittest.main()
