import json
from pathlib import Path
import unittest

from verify_multiplayer import verify_last_player_equilibrium


class OpeningEquilibriumTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = Path(__file__).resolve().parents[1] / "proofs" / "multiplayer"
        cls.proof = cls.load("3-last-player-equilibrium-opening.json")
        cls.denial = cls.load("3-deny-1.json")

    @classmethod
    def load(cls, file):
        return json.loads((cls.directory / file).read_text())

    def test_three_player_winning_equilibrium(self):
        result = verify_last_player_equilibrium(3, self.proof, self.denial)
        self.assertEqual(result["possible_equilibrium_winner"], 3)
        self.assertEqual(result["guarded_placements"], 48)
        self.assertEqual(result["tail"]["plies_bound"], 20)

    def test_four_player_winning_equilibrium(self):
        result = verify_last_player_equilibrium(
            4, self.load("4-last-player-equilibrium-opening.json"),
            self.load("4-deny-1.json"), self.load("4-deny-2-openings.json")
        )
        self.assertEqual(result["possible_equilibrium_winner"], 4)
        self.assertEqual(result["guarded_placements"], 47)
        self.assertEqual(result["tail"]["plies_bound"], 33)

    def test_reject_missing_opening_reply(self):
        guards = dict(self.proof["reply_guards"])
        del guards["33"]
        incomplete = dict(self.proof, reply_guards=guards)
        with self.assertRaisesRegex(ValueError, "omits a placement"):
            verify_last_player_equilibrium(3, incomplete, self.denial)


if __name__ == "__main__":
    unittest.main()
