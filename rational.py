"""Tie-aware backward induction: win > all losses; no invented tie-breaks.

Returns an outer bound on subgame-perfect winners. Bit 0 means unresolved or
possibly infinite play, not a proved draw. A singleton player bit is a proof.
"""

from functools import lru_cache
import time


def analyze(root, depth=8, max_nodes=100000, seconds=5):
    started = time.monotonic()
    nodes = {}
    cache = {}
    visits = 0

    def visit(p, d):
        nonlocal visits
        key = p, d
        if key in cache:
            return cache[key]
        ident = str(len(nodes))
        nodes[ident] = {}
        cache[key] = ident
        visits += 1
        winner = p.winner()
        if winner is not None:
            nodes[ident] = {"mask": 1 << winner, "terminal": True, "children": []}
            return ident
        if not d or visits >= max_nodes or time.monotonic() - started >= seconds:
            nodes[ident] = {
                "mask": 1
                | sum(
                    1 << v
                    for v in (p.present() | set(range(p.placed + 1, p.players + 1)))
                ),
                "frontier": True,
                "children": [],
            }
            return ident
        children = []
        mask = 0
        for m in p.moves():
            child = visit(p.play(m), d - 1)
            children.append({"move": m, "id": child})
            value = nodes[child]["mask"]
            mask |= value
            if value == 1 << p.turn:
                nodes[ident] = {
                    "mask": value,
                    "own_win": True,
                    "children": [children[-1]],
                }
                return ident
        nodes[ident] = {"mask": mask, "children": children}
        return ident

    ident = visit(root, depth)
    return {
        "root": ident,
        "nodes": nodes,
        "mask": nodes[ident]["mask"],
        "visits": visits,
        "seconds": time.monotonic() - started,
    }


def verify(root, proof):
    seen = {}
    visiting = set()

    def visit(ident, p):
        ident = str(ident)
        if ident in seen:
            if seen[ident][0] != p:
                raise ValueError("Mismatched rational proof state")
            return seen[ident][1]
        if ident in visiting:
            raise ValueError("Cyclic rational certificate")
        visiting.add(ident)
        node = proof["nodes"][ident]
        children = node["children"]
        winner = p.winner()
        if winner is not None:
            value = 1 << winner
            if children or not node.get("terminal"):
                raise ValueError("Invalid terminal certificate")
        elif node.get("frontier"):
            value = 1 | sum(
                1 << v for v in (p.present() | set(range(p.placed + 1, p.players + 1)))
            )
            if children:
                raise ValueError("Invalid frontier")
        else:
            legal = p.moves()
            moves = [c["move"] for c in children]
            values = [visit(c["id"], p.play(c["move"])) for c in children]
            if node.get("own_win"):
                if len(moves) != 1 or moves[0] not in legal or values[0] != 1 << p.turn:
                    raise ValueError("Unproved own-win pruning")
                value = 1 << p.turn
            else:
                if len(moves) != len(legal) or set(moves) != set(legal):
                    raise ValueError("Missing legal action")
                value = 1 << p.turn if 1 << p.turn in values else 0
                if not value:
                    for childvalue in values:
                        value |= childvalue
        if value != node["mask"]:
            raise ValueError("Invalid outcome set")
        visiting.remove(ident)
        seen[ident] = (p, value)
        return value

    value = visit(proof["root"], root)
    return {"mask": value, "verified_nodes": len(seen)}
