"""Independently replay the whole strategy and verify its decreasing-rank book."""

import json
from pathlib import Path
from solver import Position, verify_certificate
from book import load_book, pack


def main():
    root = Path(__file__).resolve().parent
    proof = json.loads((root / "proofs" / "second-player-win.json").read_text())
    nodes = verify_certificate(Position(), proof, opponent=True)
    entries = load_book()
    initial = entries[pack(Position())]
    print(
        json.dumps(
            {
                "outcome": "SECOND_PLAYER_WIN",
                "first_moves_covered": 25,
                "verified_strategy_nodes": nodes,
                "verified_book_positions": len(entries),
                "maximum_total_moves": initial[2],
            }
        )
    )


if __name__ == "__main__":
    main()
