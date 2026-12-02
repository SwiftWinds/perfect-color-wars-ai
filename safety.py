"""Independently verify a closed strategy that prevents a chosen player winning.

Cycles are allowed and explicitly reported. This certificate does not by itself
claim that some other player must eventually win.
"""

import json
from pathlib import Path
import subprocess


def verify_safety(root, proof, target):
    contexts = {}
    todo = [(str(proof["root"]), root)]
    edges = {}
    terminals = set()
    elimination_leaves = 0
    while todo:
        ident, position = todo.pop()
        if ident in contexts:
            if contexts[ident] != position:
                raise ValueError("Safety proof position mismatch")
            continue
        contexts[ident] = position
        children = proof["nodes"][ident]["children"]
        winner = position.winner()
        if winner is not None:
            if winner == target or children:
                raise ValueError("Safety proof permits target victory")
            terminals.add(winner)
        elif proof["nodes"][ident].get("eliminated"):
            elimination_leaves += 1
            if (
                children
                or position.placed != position.players
                or target in position.present()
            ):
                raise ValueError("Invalid elimination invariant")
        else:
            legal = position.moves()
            choices = [child["move"] for child in children]
            if position.turn == target:
                if len(choices) != len(legal) or set(choices) != set(legal):
                    raise ValueError("Safety proof omits target action")
            elif len(choices) != 1 or choices[0] not in legal:
                raise ValueError("Invalid safety strategy action")
        edges[ident] = [str(child["id"]) for child in children]
        for child in children:
            todo.append((str(child["id"]), position.play(child["move"])))
    # Kahn's algorithm detects any reachable cycle without recursive stack limits
    incoming = {ident: 0 for ident in contexts}
    for children in edges.values():
        for child in children:
            incoming[child] += 1
    queue = [ident for ident, degree in incoming.items() if not degree]
    removed = 0
    while queue:
        ident = queue.pop()
        removed += 1
        for child in edges[ident]:
            incoming[child] -= 1
            if not incoming[child]:
                queue.append(child)
    return {
        "verified_nodes": len(contexts),
        "contains_cycles": removed != len(contexts),
        "elimination_leaves": elimination_leaves,
        "termination_proved": removed == len(contexts) and not elimination_leaves,
        "possible_terminal_winners": sorted(terminals),
        "target_can_guarantee_win": False,
    }


def solve_safety(position, target, seconds=30, max_nodes=1000000, certificate=None):
    command = [
        str(Path(__file__).resolve().parent / "native" / "safety"),
        str(seconds),
        str(max_nodes),
        str(target),
    ]
    if certificate is not None:
        command.append(str(certificate))
    result = subprocess.run(
        command,
        input=position.wire(),
        capture_output=True,
        text=True,
        check=True,
        timeout=seconds + 20,
    )
    return json.loads(result.stdout)
