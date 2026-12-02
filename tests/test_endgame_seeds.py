import json
from pathlib import Path
import tempfile
import unittest

from endgame_seeds import build, from_key, relabel, state_key
from coalition_lemmas import canonical, key as lemma_key
from multiplayer import MultiPosition, cell, solve_retained


class EndgameSeedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        entries = json.loads(Path("proofs/multiplayer/lemmas.json").read_text())
        cls.books = {players: build(entries, players) for players in (3, 4)}

    def test_transferred_proof_is_reconstructed_and_verified(self):
        for players, seeds in self.books.items():
            key = next(iter(seeds))
            position = from_key(key)
            with tempfile.TemporaryDirectory() as folder:
                result = solve_retained(
                    position,
                    players,
                    folder,
                    seconds=3,
                    depth=seeds[key][1],
                    table_bits=14,
                    seed_endgames=True,
                )
                self.assertEqual(result["status"], "DENIED")
                self.assertGreater(result["verified_nodes"], 0)
                self.assertEqual(result["verified_endgame_seeds"], len(seeds))

    def test_relabel_preserves_turns_and_every_legal_transition(self):
        for players, seeds in self.books.items():
            for key in list(seeds)[::max(1, len(seeds) // 12)]:
                original = from_key(key)
                for destination in (3, 4):
                    mapped = relabel(original, players, destination)
                    if mapped is None:
                        continue
                    self.assertEqual(original.moves(), mapped.moves())
                    for move in original.moves():
                        left = relabel(original.play(move), players, destination)
                        right = relabel(mapped.play(move), destination, destination)
                        self.assertEqual(state_key(left)[0], state_key(right)[0])

    def test_live_players_cannot_be_deleted(self):
        original = MultiPosition(
            3, 4,
            (cell(1, 1), cell(2, 1), cell(3, 1), cell(4, 1), 0, 0, 0, 0, 0),
            1, 4,
        )
        self.assertIsNone(relabel(original, 4, 3))
        with self.assertRaises(ValueError):
            relabel(MultiPosition.initial(3), 3, 4)

    def test_enlarging_coalition_can_choose_from_previously_uncontrolled_moves(self):
        state = MultiPosition(2, 3, (cell(1, 3), cell(3, 1), 0, cell(2, 1)), 3, 3)
        entries = {}
        for rank, move in zip((4, 3, 2, 1), (1, 0, 3, 1)):
            _, mapping = canonical(state)
            entries[lemma_key(state, 1)] = [mapping[move] if state.turn == 1 else -1, rank]
            state = state.play(move)
        self.assertEqual(state.winner(), 1)
        seeds = build(entries, 3, 2)
        self.assertTrue(seeds)


if __name__ == "__main__":
    unittest.main()
