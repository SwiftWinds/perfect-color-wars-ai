import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from multiplayer import MultiPosition, verify_coalition
from opening_search import opening_prefixes, prepare, transforms, wrap_prefix


class OpeningSearchTests(unittest.TestCase):
    def test_symmetries_cover_every_ordered_pair(self):
        representatives = set(opening_prefixes(7, 2))
        self.assertEqual(len(representatives), 315)
        mappings = transforms(7)
        for a in range(49):
            for b in range(49):
                if a != b:
                    self.assertIn(min((m[a], m[b]) for m in mappings), representatives)

    def test_checkpoint_resume_and_root_certificate(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            prefixes, states = prepare(3, 3, directory, 2)
            command = [
                str(Path("native/batch").resolve()),
                "2",
                "16",
                "10",
                "3",
                folder,
                "1",
            ]
            source = (directory / "jobs.txt").read_text()
            first = subprocess.run(
                command, input=source, text=True, capture_output=True, check=True
            )
            events = [json.loads(line) for line in first.stdout.splitlines()]
            found = next(
                event for event in events if event.get("status") == "OPPONENT_PROVEN"
            )
            index = int(found["job"][1:])
            proof = json.loads((directory / f"j{index}.json").read_text())
            verify_coalition(states[index], proof, {1, 2}, {1, 2})
            combined = wrap_prefix(proof, prefixes[index])
            verify_coalition(MultiPosition.initial(3, 2), combined, {1, 2}, {1, 2})
            second = subprocess.run(
                command, input=source, text=True, capture_output=True, check=True
            )
            resumed = json.loads(second.stdout.splitlines()[0])
            self.assertGreater(resumed["visits"], 0)
            self.assertGreater(resumed["cursor"], 0)
            checkpoint = directory / "checkpoint.bin"
            content = bytearray(checkpoint.read_bytes())
            content[0] ^= 1
            checkpoint.write_bytes(content)
            broken = subprocess.run(
                command, input=source, text=True, capture_output=True
            )
            self.assertNotEqual(broken.returncode, 0)
            self.assertIn("different binary or job manifest", broken.stderr)


if __name__ == "__main__":
    unittest.main()
