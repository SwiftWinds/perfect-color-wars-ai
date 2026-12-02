"""Assemble and verify a complete second-player strategy from six opening proofs."""

import hashlib
from book import pack, validate_book, rules_hash
import json
from pathlib import Path

from solver import Position, verify_certificate

ROOT = Path(__file__).resolve().parent


def symmetries():
    result = []
    for t in range(8):
        mapping = []
        for i in range(25):
            r, c = divmod(i, 5)
            if t >= 4:
                c = 4 - c
            for _ in range(t % 4):
                r, c = c, 4 - r
            mapping.append(r * 5 + c)
        result.append(mapping)
    return result


def build():
    nodes = {"0": {"children": []}}
    next_id = 1
    covered = set()
    summary = []
    for opening in (0, 1, 2, 6, 7, 12):
        path = ROOT / "proofs" / f"opening-{opening}.json"
        source = json.loads(path.read_text())
        verify_certificate(Position().play(opening), source)
        if "nodes" not in source:
            converted = {}

            def flatten(node):
                ident = str(len(converted))
                converted[ident] = {"children": []}
                for child in node["children"]:
                    child_id = flatten(child)
                    converted[ident]["children"].append(
                        {"move": child["move"], "id": child_id}
                    )
                return ident

            source = {"root": flatten(source), "nodes": converted}
        for mapping in symmetries():
            first = mapping[opening]
            if first in covered:
                continue
            covered.add(first)
            ids = {old: str(next_id + i) for i, old in enumerate(source["nodes"])}
            next_id += len(ids)
            for old, node in source["nodes"].items():
                nodes[ids[old]] = {
                    "children": [
                        {"move": mapping[c["move"]], "id": ids[str(c["id"])]}
                        for c in node["children"]
                    ]
                }
            root = ids[str(source["root"])]
            nodes["0"]["children"].append({"move": first, "id": root})
            summary.append(
                {
                    "first_move": first,
                    "reply": nodes[root]["children"][0]["move"],
                    "source": path.name,
                }
            )
    if covered != set(range(25)):
        raise ValueError("Incomplete opening coverage")
    proof = {"root": "0", "nodes": nodes}
    count = verify_certificate(Position(), proof, opponent=True)
    ranks = {}

    def height(ident):
        ident = str(ident)
        if ident not in ranks:
            ranks[ident] = max(
                (height(c["id"]) + 1 for c in nodes[ident]["children"]), default=0
            )
        return ranks[ident]

    height("0")
    entries = {}
    visited = set()

    def collect(ident, p, depth):
        ident = str(ident)
        if ident in visited:
            return
        visited.add(ident)
        children = nodes[ident]["children"]
        if children:
            score = 1 if depth % 2 else -1
            choice = (
                children[0]
                if score == 1
                else max(children, key=lambda c: ranks[str(c["id"])])
            )
            entry = [score, choice["move"], ranks[ident]]
            key = pack(p)
            old = entries.get(key)
            if old and old[0] != score:
                raise ValueError("Contradictory certificates")
            if old is None or entry[2] < old[2]:
                entries[key] = entry
        for c in children:
            collect(c["id"], p.play(c["move"]), depth + 1)

    collect("0", Position(), 0)
    validate_book(entries)
    proof_text = json.dumps(proof, separators=(",", ":")) + "\n"
    (ROOT / "proofs" / "second-player-win.json").write_text(proof_text)
    book = {
        "format": 1,
        "rules": "jindoblu-ordered-waves-v1",
        "rules_sha256": rules_hash(),
        "proof_sha256": hashlib.sha256(proof_text.encode()).hexdigest(),
        "verified_nodes": count,
        "maximum_plies": ranks["0"],
        "entries": entries,
    }
    (ROOT / "proofs" / "book.json").write_text(
        json.dumps(book, separators=(",", ":")) + "\n"
    )
    summary.sort(key=lambda x: x["first_move"])
    (ROOT / "proofs" / "openings.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(
        json.dumps(
            {
                "verified_nodes": count,
                "book_positions": len(entries),
                "maximum_plies": ranks["0"],
                "outcome": "SECOND_PLAYER_WIN",
                "all_first_moves": len(covered),
            }
        )
    )


if __name__ == "__main__":
    build()
