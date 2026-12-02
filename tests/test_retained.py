import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from multiplayer import MultiPosition, solve_retained


class RetainedSearchTests(unittest.TestCase):
    def test_win_denial_and_resume(self):
        for players in (2, 3, 4):
            position = MultiPosition.initial(players, 2)
            with tempfile.TemporaryDirectory() as folder:
                first = solve_retained(
                    position, players, folder, seconds=2, depth=12, table_bits=12
                )
                self.assertEqual(
                    first["status"], "PROVEN" if players == 2 else "DENIED"
                )
                self.assertGreater(first["verified_nodes"], 0)
                second = solve_retained(
                    position, players, folder, seconds=2, depth=12, table_bits=12
                )
                self.assertEqual(first["status"], second["status"])
                self.assertGreater(second["visits"], first["visits"])

    def test_eliminated_player_and_horizon_remain_distinct(self):
        position = MultiPosition.initial(3)
        for move in (0, 48, 1, 0):
            position = position.play(move)
        with tempfile.TemporaryDirectory() as folder:
            result = solve_retained(
                position, 3, folder, seconds=2, depth=1, table_bits=12
            )
            self.assertEqual(result["status"], "DENIED")
            self.assertEqual(result["elimination_leaves"], 1)
        with tempfile.TemporaryDirectory() as folder:
            result = solve_retained(
                MultiPosition.initial(3), 3, folder, seconds=2, depth=1, table_bits=12
            )
            self.assertEqual(result["status"], "UNKNOWN")

    def test_import_existing_batch_cache(self):
        position = MultiPosition.initial(3, 2)
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "batch"
            target = Path(folder) / "retained"
            subprocess.run(
                ["native/batch", "2", "12", "12", "3", str(source), "1"],
                input="j0 " + position.wire(),
                text=True,
                capture_output=True,
                check=True,
            )
            result = solve_retained(
                position,
                3,
                target,
                seconds=2,
                depth=12,
                table_bits=12,
                import_cache=source / "checkpoint.bin",
                import_executable=Path("native/batch").resolve(),
            )
            self.assertEqual(result["status"], "DENIED")
            self.assertGreater(result["verified_nodes"], 0)

    def test_wrong_position_cannot_reuse_cache(self):
        with tempfile.TemporaryDirectory() as folder:
            root = MultiPosition.initial(3, 2)
            solve_retained(root, 3, folder, seconds=2, depth=12, table_bits=12)
            with self.assertRaises(subprocess.CalledProcessError):
                solve_retained(
                    root.play(0), 3, folder, seconds=2, depth=12, table_bits=12
                )


if __name__ == "__main__":
    unittest.main()
