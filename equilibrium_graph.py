"""Find subgame-perfect outcomes, including cycles, with win-only preferences."""

import argparse
from collections import deque
import json
from pathlib import Path
import time

from multiplayer import MultiPosition


def _outcomes(position):
    winner = position.winner()
    if winner is not None:
        return 1 << winner
    eligible = position.present() | set(range(position.placed + 1, position.players + 1))
    return 1 | sum(1 << player for player in eligible)


def collect(root, max_states, seconds):
    """Record complete move lists or explicit frontiers in a reachable arena."""
    deadline = time.monotonic() + seconds
    states = [root]
    index = {root: 0}
    edges = []
    for state in states:
        if state.winner() is not None:
            edges.append([])
            continue
        if time.monotonic() >= deadline:
            edges.append(None)
            continue
        successors = [(move, state.play(move)) for move in state.moves()]
        new = {child for _, child in successors if child not in index}
        if len(states) + len(new) > max_states:
            edges.append(None)
            continue
        children = []
        for move, child in successors:
            if child not in index:
                index[child] = len(states)
                states.append(child)
            children.append([move, index[child]])
        edges.append(children)
    return {"edges": edges}


def _replay(root, proof):
    edges = proof["edges"]
    if not isinstance(edges, list) or not edges:
        raise ValueError("Missing proof arena")
    states = {0: root}
    pending = deque([0])
    parents = [[] for _ in edges]
    while pending:
        parent = pending.popleft()
        state = states[parent]
        children = edges[parent]
        if state.winner() is not None:
            if children != []:
                raise ValueError("Terminal position has children")
            continue
        if children is None:
            continue
        legal = set(state.moves())
        for move, index in children:
            if move not in legal or type(index) is not int or not 0 <= index < len(edges):
                raise ValueError("Invalid action or successor")
            legal.remove(move)
            child = state.play(move)
            if index not in states:
                states[index] = child
                pending.append(index)
            elif states[index] != child:
                raise ValueError("Arena node represents different positions")
            parents[index].append(parent)
        if legal:
            raise ValueError("Arena omits a legal action")
    if len(states) != len(edges):
        raise ValueError("Arena contains unreachable nodes")
    return [states[i] for i in range(len(edges))], parents


def _labels(states, edges, parents, optimistic):
    """Prune unsupported outcomes until every remaining label is credible."""
    eligible = [_outcomes(state) for state in states]
    endpoints = [
        mask if state.winner() is not None or (optimistic and children is None) else 0
        for state, mask, children in zip(states, eligible, edges)
    ]
    labels = [
        mask if children else endpoint
        for mask, children, endpoint in zip(eligible, edges, endpoints)
    ]
    while True:
        previous = labels.copy()
        for i, (state, children) in enumerate(zip(states, edges)):
            if not children:
                continue
            actor = 1 << state.turn
            if labels[i] & ~actor and any(not (labels[j] & ~actor) for _, j in children):
                labels[i] &= actor

        for player in range(1, states[0].players + 1):
            bit = 1 << player
            supported = [bool(mask & bit) for mask in endpoints]
            pending = deque(i for i, fixed in enumerate(supported) if fixed)
            while pending:
                child = pending.popleft()
                for i in parents[child]:
                    if labels[i] & bit and not supported[i]:
                        supported[i] = True
                        pending.append(i)
            for i, found in enumerate(supported):
                if not found:
                    labels[i] &= ~bit

        # A finite graph has an infinite draw continuation exactly when there
        # is always another vertex carrying the draw label.
        options = [0] * len(states)
        pending = deque()
        for i, children in enumerate(edges):
            if labels[i] & 1 and not endpoints[i] & 1:
                options[i] = sum(labels[j] & 1 for _, j in children)
                if not options[i]:
                    pending.append(i)
        while pending:
            child = pending.popleft()
            labels[child] &= ~1
            for i in parents[child]:
                if labels[i] & 1 and not endpoints[i] & 1:
                    options[i] -= 1
                    if not options[i]:
                        pending.append(i)

        if labels == previous:
            return labels[0]


def verify(root, proof):
    """Independently replay the arena before deriving its outcome bounds."""
    states, parents = _replay(root, proof)
    edges = proof["edges"]
    lower = _labels(states, edges, parents, optimistic=False)
    upper = _labels(states, edges, parents, optimistic=True)
    universe = _outcomes(root)
    if lower & ~upper or not upper:
        raise ValueError("Inconsistent equilibrium bounds")

    def players(mask):
        return [i for i in range(root.players + 1) if mask & (1 << i)]

    return {
        "possible": players(lower),
        "excluded": players(universe & ~upper),
        "unknown": players(upper & ~lower),
        "states": len(states),
        "frontier": sum(children is None for children in edges),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--players", type=int, choices=(3, 4), required=True)
    parser.add_argument("--prefix", type=int, nargs="*", default=())
    parser.add_argument("--max-states", type=int, default=100000)
    parser.add_argument("--seconds", type=float, default=15)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--certificate", type=Path)
    mode.add_argument("--verify", type=Path)
    args = parser.parse_args()
    if args.max_states < 1 or not args.seconds > 0:
        parser.error("Search limits must be positive")

    root = MultiPosition.initial(args.players)
    for move in args.prefix:
        root = root.play(move)
    if args.verify:
        proof = json.loads(args.verify.read_text())
    else:
        proof = collect(root, args.max_states, args.seconds)
    result = verify(root, proof)
    if args.certificate:
        args.certificate.write_text(json.dumps(proof, separators=(",", ":")) + "\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
