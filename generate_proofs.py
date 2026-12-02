"""Re-run exact search for the six symmetry classes, verify, then rebuild the book."""

import argparse
import json
from pathlib import Path
import tempfile
from build_book import build
from solver import Position, solve_proof_number, verify_certificate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=float, default=60)
    parser.add_argument("--max-nodes", type=int, default=5_000_000)
    parser.add_argument("--depth", type=int, default=96)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="color-wars-proofs-") as folder:
        for opening in (0, 1, 2, 6, 7, 12):
            p = Position().play(opening)
            path = Path(folder) / f"opening-{opening}.json"
            result = solve_proof_number(
                p, args.seconds, args.depth, args.max_nodes, certificate=path
            )
            print(json.dumps({"opening": opening, **result}), flush=True)
            if result["outcome"] != "WIN":
                raise SystemExit("Search incomplete; existing solution left intact")
            verify_certificate(p, json.loads(path.read_text()))
        for path in Path(folder).glob("*.json"):
            (root / "proofs" / path.name).write_bytes(path.read_bytes())
    build()


if __name__ == "__main__":
    main()
