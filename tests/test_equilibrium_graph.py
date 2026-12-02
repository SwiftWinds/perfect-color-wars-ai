from dataclasses import dataclass
import json
from pathlib import Path
import unittest

from equilibrium_graph import collect, verify
from multiplayer import MultiPosition


@dataclass(frozen=True)
class CyclePosition:
    index: int
    optional_win: bool
    players = 3
    placed = 3

    @property
    def turn(self):
        return self.index + 1

    def present(self):
        return {1, 2, 3} if self.index < 2 else {1}

    def winner(self):
        return 1 if self.index == 2 else None

    def moves(self):
        if self.index == 2:
            return ()
        return (0, 1) if self.index == 0 and self.optional_win else (0,)

    def play(self, action):
        return CyclePosition(2 if action == 1 else 1 - self.index, self.optional_win)


class EquilibriumGraphTests(unittest.TestCase):
    def test_draw_requires_a_closed_continuation(self):
        root = CyclePosition(0, False)
        full = verify(root, collect(root, max_states=10, seconds=2))
        self.assertEqual(full["possible"], [0])
        self.assertEqual(full["unknown"], [])
        cut = verify(root, collect(root, max_states=1, seconds=2))
        self.assertEqual(cut["possible"], [])
        self.assertIn(0, cut["unknown"])

    def test_player_can_leave_cycle_to_win(self):
        root = CyclePosition(0, True)
        result = verify(root, collect(root, max_states=10, seconds=2))
        self.assertEqual(result["possible"], [1])
        self.assertEqual(result["excluded"], [0, 2, 3])
        self.assertEqual(result["unknown"], [])

    def test_replay_rejects_missing_moves(self):
        root = CyclePosition(0, True)
        proof = collect(root, max_states=10, seconds=2)
        proof["edges"][0].pop()
        with self.assertRaisesRegex(ValueError, "omits a legal action"):
            verify(root, proof)

    def test_both_winners_in_reachable_kingmaker_positions(self):
        fixtures = Path(__file__).parents[1] / "proofs" / "multiplayer"
        for n in (3, 4):
            with self.subTest(players=n):
                case = json.loads((fixtures / f"kingmaker-{n}.json").read_text())
                root = MultiPosition.initial(n)
                for move in case["history"]:
                    root = root.play(move)
                result = verify(root, collect(root, max_states=6000, seconds=5))
                self.assertEqual(result["possible"], [2, 3])
                self.assertEqual(result["unknown"], [])
