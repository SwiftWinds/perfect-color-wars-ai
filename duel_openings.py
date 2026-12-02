"""Reduce fixed multiplayer openings to their distinct surviving duels."""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass
import json
from pathlib import Path

from multiplayer import MultiPosition, count, owner, solve_retained, verify_coalition
from opening_search import transforms, wrap_prefix
from safety import verify_safety


@dataclass(frozen=True)
class Reply:
    placement: int
    forced: tuple[int, ...]
    position: MultiPosition


def forced_reply(position, placement):
    state = position.play(placement)
    actions = []
    visited = set()
    while (
        state.winner() is None
        and position.players in state.present()
        and state not in visited
    ):
        legal = state.moves()
        if len(legal) != 1:
            break
        visited.add(state)
        (action,) = legal
        actions.append(action)
        state = state.play(action)
    return Reply(placement, tuple(actions), state)


def duel_key(state, orientations):
    target = state.players
    pattern = tuple(
        (3 * (owner(cell) == target) + count(cell)) if cell else 0
        for cell in state.board
    )
    canonical = []
    for mapping in orientations:
        board = [0] * len(pattern)
        for source, destination in enumerate(mapping):
            board[destination] = pattern[source]
        canonical.append(tuple(board))
    best = min(range(len(canonical)), key=canonical.__getitem__)
    return (state.turn == target, canonical[best]), orientations[best]


def group_replies(position):
    """Use rotations/reflections after each compulsory turn has been played."""
    if position.placed != position.players - 1 or position.turn != position.players:
        raise ValueError("Expected the last player to be about to place")
    orientations = transforms(position.width)
    groups = defaultdict(list)
    other = []
    for placement in position.moves():
        branch = forced_reply(position, placement)
        board = branch.position
        if position.players not in board.present() or board.winner() is not None:
            other.append(branch)
        elif len(board.present()) == 2:
            code, orientation = duel_key(board, orientations)
            groups[code].append((branch, orientation))
        else:
            other.append(branch)
    return list(groups.values()), other


def reorient(proof, source, destination, prefix):
    reverse = {mapped: original for original, mapped in enumerate(destination)}
    return {
        "root": f"{prefix}:{proof['root']}",
        "nodes": {
            f"{prefix}:{ident}": dict(
                row,
                children=[
                    {
                        "move": reverse[source[edge["move"]]],
                        "id": f"{prefix}:{edge['id']}",
                    }
                    for edge in row["children"]
                ],
            )
            for ident, row in proof["nodes"].items()
        },
    }


def joined_denial(initial, prefix, position, replies):
    if set(replies) != set(position.moves()):
        raise ValueError("Denial must cover every last placement")
    tree = {"root": "last", "nodes": {"last": {"children": []}}}
    identity = tuple(range(position.width**2))
    for move, reply in sorted(replies.items()):
        branch = reorient(reply, identity, identity, move)
        tree["nodes"]["last"]["children"].append({"move": move, "id": branch["root"]})
        tree["nodes"].update(branch["nodes"])
    proof = wrap_prefix(tree, prefix)
    return proof, verify_safety(initial, proof, initial.players)


def solve_fixed_opening(
    players, prefix, directory, seconds, depth, table_bits, width=7
):
    """Search once per reduced duel and replay every literal opening reply."""
    initial = MultiPosition.initial(players, width)
    position = initial
    for move in prefix:
        position = position.play(move)
    groups, other = group_replies(position)
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    metadata = directory / "opening.json"
    opening = {"players": players, "width": width, "prefix": list(prefix)}
    if metadata.exists() and json.loads(metadata.read_text()) != opening:
        raise ValueError("Directory belongs to a different opening")
    metadata.write_text(json.dumps(opening) + "\n")

    replies = {}
    report = {"prefix": list(prefix), "duels": [], "other": [], "status": "UNKNOWN"}
    eliminated = {"root": "end", "nodes": {"end": {"children": [], "eliminated": True}}}
    for branch in other:
        winner = branch.position.winner()
        if winner == players:
            terminal = {"root": "end", "nodes": {"end": {"children": []}}}
            proof = wrap_prefix(terminal, branch.forced) if branch.forced else terminal
            checked = verify_coalition(
                position.play(branch.placement), proof, {players}, {players}
            )
            (directory / "conditional-win.json").write_text(json.dumps(proof) + "\n")
            report.update(
                status="PROVEN_FROM_PREFIX",
                placement=branch.placement,
                verified=checked,
            )
            return report
        if players in branch.position.present():
            report["other"].append(branch.placement)
            continue
        proof = wrap_prefix(eliminated, branch.forced) if branch.forced else eliminated
        verify_safety(position.play(branch.placement), proof, players)
        replies[branch.placement] = proof

    for group in groups:
        guide, source = group[0]
        cache = directory / str(guide.placement)
        answer = solve_retained(
            guide.position, players, cache, seconds, depth, table_bits
        )
        status = answer["status"]
        row = {
            "placements": [branch.placement for branch, _ in group],
            "status": status,
        }
        report["duels"].append(row)
        if status == "PROVEN":
            proof = json.loads((cache / "proof.json").read_text())
            literal = wrap_prefix(proof, guide.forced) if guide.forced else proof
            row["verified"] = verify_coalition(
                position.play(guide.placement), literal, {players}, {players}
            )
            (directory / "conditional-win.json").write_text(json.dumps(literal) + "\n")
            report.update(status="PROVEN_FROM_PREFIX", placement=guide.placement)
            return report
        if status != "DENIED":
            continue
        proof = json.loads((cache / "proof.json").read_text())
        for branch, destination in group:
            translated = reorient(proof, source, destination, "duel")
            if branch.forced:
                translated = wrap_prefix(translated, branch.forced)
            verify_safety(position.play(branch.placement), translated, players)
            replies[branch.placement] = translated

    report["checked_placements"] = sorted(replies)
    if len(replies) == len(position.moves()):
        proof, checked = joined_denial(initial, prefix, position, replies)
        (directory / "root-denial.json").write_text(json.dumps(proof) + "\n")
        report.update(status="ROOT_DENIED", verified=checked)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("players", choices=(3, 4), type=int)
    parser.add_argument("prefix", nargs="+", type=int)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--seconds", type=float, default=30)
    parser.add_argument("--depth", type=int, default=128)
    parser.add_argument("--table-bits", type=int, default=22)
    parser.add_argument("--width", type=int, default=7)
    args = parser.parse_args()
    print(
        json.dumps(
            solve_fixed_opening(
                args.players,
                args.prefix,
                args.directory,
                args.seconds,
                args.depth,
                args.table_bits,
                args.width,
            ),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
