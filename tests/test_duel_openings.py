import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from duel_openings import group_replies, solve_fixed_opening
from multiplayer import MultiPosition
from safety import verify_safety


class DuelOpeningsTests(unittest.TestCase):
    def test_compulsory_turns_expose_additional_reflections(self):
        position = MultiPosition.initial(4).play(24).play(17).play(31)
        groups, eliminated = group_replies(position)
        orbit = [tuple(branch.placement for branch, _ in group) for group in groups]
        self.assertIn((0, 6, 42, 48), orbit)
        self.assertEqual(len(groups), 11)
        self.assertEqual(len(eliminated), 8)
        self.assertEqual(
            {choice for orbit_members in orbit for choice in orbit_members}
            | {branch.placement for branch in eliminated},
            set(position.moves()),
        )

    def test_merged_denial_replays_from_empty_board(self):
        with TemporaryDirectory() as directory:
            result = solve_fixed_opening(3, (0, 1), directory, 2, 24, 12, 2)
            self.assertEqual(result["status"], "ROOT_DENIED")
            certificate = json.loads((Path(directory) / "root-denial.json").read_text())
            replay = verify_safety(MultiPosition.initial(3, 2), certificate, 3)
            self.assertFalse(replay["target_can_guarantee_win"])
            self.assertEqual(result["checked_placements"], [2, 3])

    def test_complete_duel_proof_covers_mirrored_replies(self):
        with TemporaryDirectory() as directory:
            result = solve_fixed_opening(3, (4, 1), directory, 2, 24, 12, 3)
            self.assertEqual(result["status"], "ROOT_DENIED")
            self.assertEqual(
                result["duels"], [{"placements": [6, 8], "status": "DENIED"}]
            )
            self.assertEqual(result["verified"]["possible_terminal_winners"], [1])

    def test_requires_last_player_to_be_placing(self):
        with self.assertRaisesRegex(ValueError, "last player"):
            group_replies(MultiPosition.initial(3))
