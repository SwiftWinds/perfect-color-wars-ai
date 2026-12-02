"""Checked coalition reachability lemmas usable by equilibrium existence search.

Lemma: if coalition C can force a terminal winner in C, some subgame-perfect
outcome is in C. At an actor in C, any profitable deviation wins for that actor
and remains in C; at actors outside C all actions stay in the winning proof.
Unspecified subgames may be completed by reachability-game SPE existence.
"""

import json
from pathlib import Path
from multiplayer import MultiPosition, cell, owner, count, verify_coalition

ROOT = Path(__file__).resolve().parent


def canonical(p):
    maps = []
    for t in range(8):
        m = []
        for i in range(p.width * p.width):
            r, c = divmod(i, p.width)
            if t >= 4:
                c = p.width - 1 - c
            for _ in range(t % 4):
                r, c = c, p.width - 1 - r
            m.append(r * p.width + c)
        maps.append(m)
    best = None
    mapping = None
    for m in maps:
        b = [0] * len(p.board)
        for i, v in enumerate(p.board):
            b[m[i]] = 0 if not v else (owner(v) - 1) * 3 + count(v)
        if best is None or tuple(b) < best:
            best = tuple(b)
            mapping = m
    return best, mapping


def normalized_mask(p, mask):
    return (
        mask if p.placed < p.players else mask & sum(1 << (q - 1) for q in p.present())
    )


def key(p, mask):
    b, _ = canonical(p)
    mask = normalized_mask(p, mask)
    return (
        ":".join(map(str, (p.width, p.players, p.turn, p.placed, mask)))
        + ":"
        + "".join(format(v, "x") for v in b)
    )


def position(k):
    w, n, t, placed, mask, b = k.split(":")
    w, n, t, placed, mask = map(int, (w, n, t, placed, mask))
    values = [int(v, 16) for v in b]
    return (
        MultiPosition(
            w,
            n,
            tuple(
                0 if not v else cell((v - 1) // 3 + 1, (v - 1) % 3 + 1) for v in values
            ),
            t,
            placed,
        ),
        mask,
    )


def validate(entries):
    for k, (move, rank) in entries.items():
        p, mask = position(k)
        legal = p.moves()
        controlled = bool(mask & (1 << (p.turn - 1)))
        if rank < 1 or (controlled and move not in legal):
            raise ValueError("Bad coalition lemma")
        for m in ((move,) if controlled else legal):
            child = p.play(m)
            winner = child.winner()
            if winner is not None:
                if not (mask & (1 << (winner - 1))):
                    raise ValueError("False coalition winner")
                childrank = 0
            else:
                childrank = entries[key(child, mask)][1]
            if childrank >= rank:
                raise ValueError("Circular coalition lemma")
    return len(entries)


def build():
    entries = {}
    sources = []
    for n in (3, 4):
        for target in range(1, n + 1):
            path = ROOT / "proofs" / "multiplayer" / f"{n}-deny-{target}.json"
            if not path.exists():
                continue
            p = MultiPosition.initial(n)
            coalition = set(range(1, n + 1)) - {target}
            mask = sum(1 << (q - 1) for q in coalition)
            proof = json.loads(path.read_text())
            verify_coalition(p, proof, coalition, coalition)
            ranks = {}

            def height(i):
                i = str(i)
                if i not in ranks:
                    ranks[i] = max(
                        (1 + height(c["id"]) for c in proof["nodes"][i]["children"]),
                        default=0,
                    )
                return ranks[i]

            height(proof["root"])
            seen = set()

            def collect(i, p):
                i = str(i)
                if i in seen:
                    return
                seen.add(i)
                children = proof["nodes"][i]["children"]
                if children:
                    _, mapping = canonical(p)
                    m = mapping[children[0]["move"]] if p.turn in coalition else -1
                    k = key(p, mask)
                    entry = [m, ranks[i]]
                    if k not in entries or entries[k][1] > entry[1]:
                        entries[k] = entry
                for c in children:
                    collect(c["id"], p.play(c["move"]))

            collect(proof["root"], p)
            sources.append(path.name)
    validate(entries)
    (ROOT / "proofs" / "multiplayer" / "lemmas.json").write_text(
        json.dumps(entries, separators=(",", ":"))
    )
    for n in (3, 4):
        with (ROOT / "proofs" / "multiplayer" / f"{n}-lemmas.txt").open("w") as out:
            for k in entries:
                p, mask = position(k)
                if p.players == n:
                    out.write(
                        f"{p.turn} {p.placed} {mask} "
                        + " ".join(str(int(v, 16)) for v in k.split(":")[-1])
                        + "\n"
                    )
    print(json.dumps({"sources": sources, "verified_lemmas": len(entries)}))


if __name__ == "__main__":
    build()
