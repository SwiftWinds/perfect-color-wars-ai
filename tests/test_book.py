import copy
import json
from pathlib import Path
import random
import unittest

from ai import get_ai_move
from book import load_book, pack, validate_book
from game import Game
from solver import Outcome, Position, solve, verify_certificate


class CompleteStrategyTests(unittest.TestCase):
    def test_full_certificate_covers_all_first_moves(self):
        proof = json.loads(Path("proofs/second-player-win.json").read_text())
        root = proof["nodes"][str(proof["root"])]
        self.assertEqual({c["move"] for c in root["children"]}, set(range(25)))
        metadata = json.loads(Path("proofs/book.json").read_text())
        self.assertEqual(
            verify_certificate(Position(), proof, opponent=True),
            metadata["verified_nodes"],
        )

    def test_rank_proof_and_corruption_rejection(self):
        entries = load_book()
        self.assertEqual(validate_book(entries), len(entries))
        bad = copy.deepcopy(entries)
        bad[pack(Position())][2] = 0
        with self.assertRaises(ValueError):
            validate_book(bad)

    def test_initial_outcome_and_every_opening_are_proved_without_search(self):
        initial = solve(Position())
        self.assertEqual(initial.outcome, Outcome.LOSS)
        self.assertEqual(initial.method, "verified-book")
        for first in range(25):
            result = solve(Position().play(first))
            self.assertEqual(result.outcome, Outcome.WIN)
            self.assertEqual(result.method, "verified-book")

    def test_real_ai_wins_all_openings_against_longest_rank_reply(self):
        entries = load_book()
        for first in range(25):
            game = Game()
            game.play(first)
            while game.possible_next_moves():
                if game.is_player_1_turn():
                    p = Position.from_game(game)
                    move = max(p.moves(), key=lambda m: entries[pack(p.play(m))][2])
                else:
                    move = get_ai_move(game)
                game.play(move)
                self.assertLessEqual(game.turn_count, entries[pack(Position())][2])
            self.assertTrue(game.is_player_1_turn(), f"AI lost after opening {first}")

    def test_real_ai_wins_random_human_games(self):
        rng = random.Random(6163)
        entries = load_book()
        for _ in range(100):
            game = Game()
            while game.possible_next_moves():
                move = (
                    rng.choice(game.possible_next_moves())
                    if game.is_player_1_turn()
                    else get_ai_move(game)
                )
                game.play(move)
                self.assertLessEqual(game.turn_count, entries[pack(Position())][2])
            self.assertTrue(game.is_player_1_turn())


if __name__ == "__main__":
    unittest.main()
