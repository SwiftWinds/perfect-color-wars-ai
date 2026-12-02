"""Verified finite winning strategy; no heuristic or search is needed on policy."""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def pack(p):
    key = p.phase
    for v in p.board:
        if not -3 <= v <= 3:
            raise ValueError("Only stable positions can be packed")
        key = (key << 3) | (v + 3)
    return format(key, "x")


def unpack(key):
    value = int(key, 16)
    board = []
    for _ in range(25):
        board.append((value & 7) - 3)
        value >>= 3
    from solver import Position

    return Position(tuple(reversed(board)), value)


def rules_hash():
    return hashlib.sha256(
        (ROOT / "game.py").read_bytes() + (ROOT / "solver.py").read_bytes()
    ).hexdigest()


def validate_book(entries):
    """A decreasing rank makes this a finite proof, not just circular W/L labels."""
    for key, (score, move, rank) in entries.items():
        p = unpack(key)
        legal = p.moves()
        if score not in (-1, 1) or not legal or rank < 1 or move not in legal:
            raise ValueError(f"Invalid book entry {key}")
        required = (move,) if score == 1 else legal
        for m in required:
            child = p.play(m)
            if not child.moves():
                child_score, child_rank = -1, 0
            else:
                child_score, _, child_rank = entries[pack(child)]
            if child_score != -score or child_rank >= rank:
                raise ValueError(
                    f"Invalid or non-decreasing proof edge at {key}, move {m}"
                )
    from solver import Position

    if entries[pack(Position())][0] != -1:
        raise ValueError("Book does not prove the starting position is a loss")
    return len(entries)


@lru_cache(maxsize=1)
def load_book():
    path = ROOT / "proofs" / "book.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text())
    if data["format"] != 1 or data["rules_sha256"] != rules_hash():
        raise ValueError(
            "Winning book does not match the game; run python3 build_book.py"
        )
    validate_book(data["entries"])
    return data["entries"]


def lookup(position):
    return load_book().get(pack(position))


if __name__ == "__main__":
    entries = load_book()
    print(json.dumps({"verified_positions": len(entries), "initial_outcome": "LOSS"}))
