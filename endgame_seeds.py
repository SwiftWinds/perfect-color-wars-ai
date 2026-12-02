"""Transfer checked coalition endgames across color labels and player counts.

After placement, an absent player never returns. Rotating the surviving colors
while preserving their cyclic turn order therefore preserves every legal move.
The target is mapped to the last color and other survivors to consecutive colors.
Every transferred strategy is checked again, including all opposing actions.
"""

import json
from pathlib import Path

from coalition_lemmas import canonical, position, validate
from multiplayer import MultiPosition, cell, count, owner


def relabel(position, target, players):
    if position.placed != position.players:
        raise ValueError("Endgame transfer requires completed placement")
    sequence = [
        (target + offset - 1) % position.players + 1
        for offset in range(1, position.players)
    ]
    others = [p for p in sequence if p in position.present()]
    if len(others) >= players:
        return None
    mapping = {p: i + 1 for i, p in enumerate(others)}
    mapping[target] = players
    return MultiPosition(
        position.width,
        players,
        tuple(cell(mapping[owner(v)], count(v)) if v else 0 for v in position.board),
        mapping[position.turn],
        players,
    )


def state_key(position):
    board, mapping = canonical(position)
    return (position.width, position.players, position.turn, board), mapping


def from_key(key):
    width, players, turn, board = key
    return MultiPosition(
        width,
        players,
        tuple(cell((v - 1) // 3 + 1, (v - 1) % 3 + 1) if v else 0 for v in board),
        turn,
        players,
    )


def build(entries, players, width=7):
    if players not in (2, 3, 4):
        raise ValueError("Unsupported player count")
    validate(entries)
    seeds = {}
    for key, (move, rank) in entries.items():
        source, mask = position(key)
        if source.placed != source.players or source.width != width:
            continue
        for target in source.present():
            bit = 1 << (target - 1)
            if mask == bit:
                won = True
            elif not mask & bit:
                won = False
            else:
                continue
            mapped = relabel(source, target, players)
            if mapped is None:
                continue
            key, mapping = state_key(mapped)
            chosen = move
            if chosen < 0 and ((mapped.turn == players) == won):
                # Enlarging a coalition turns an all-actions node into a choice.
                chosen = source.moves()[0]
            candidate = (won, rank, mapping[chosen] if chosen >= 0 else -1)
            previous = seeds.get(key)
            if previous:
                if previous[0] != won:
                    raise ValueError("Contradictory transferred proofs")
                if previous[1] <= rank:
                    continue
            seeds[key] = candidate
    # Independently replay the transferred strategy in the destination game.
    for key, (won, rank, move) in seeds.items():
        state = from_key(key)
        legal = state.moves()
        controlled = (state.turn == players) == won
        if controlled and move not in legal:
            raise ValueError("Invalid transferred move")
        for action in ([move] if controlled else legal):
            child = state.play(action)
            if child.winner() is not None:
                if (child.winner() == players) != won:
                    raise ValueError("Incorrect transferred terminal")
            elif players not in child.present():
                if won:
                    raise ValueError("Transferred target was eliminated")
            else:
                child_key, _ = state_key(relabel(child, players, players))
                continuation = seeds.get(child_key)
                if not continuation or continuation[0] != won or continuation[1] >= rank:
                    raise ValueError("Incomplete transferred strategy")
    return seeds


def write(path, players, width=7):
    source = Path(__file__).with_name("proofs") / "multiplayer" / "lemmas.json"
    seeds = build(json.loads(source.read_text()), players, width)
    with Path(path).open("w") as stream:
        for (width, players, turn, board), (won, rank, _) in seeds.items():
            stream.write(
                " ".join(map(str, (width, players, turn, players, int(won), rank, *board)))
                + "\n"
            )
    return len(seeds)
