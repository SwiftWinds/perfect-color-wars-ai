"""Verify every published multiplayer claim without running a game search."""

import json
from pathlib import Path
from multiplayer import MultiPosition, neighbors, verify_coalition
from opening_search import transforms
from rational import verify
from safety import verify_safety


def verify_second_player_openings(proof):
    """Replay denial of player 2 after every pair of four-player placements."""
    root = MultiPosition.initial(4)
    orientations = transforms(root.width)
    plans = proof["plans"]
    longest = 0
    checked = 0
    for first in root.moves():
        orientation = min(orientations, key=lambda transform: transform[first])
        inverse = {mapped: original for original, mapped in enumerate(orientation)}
        responses = plans[str(orientation[first])]
        after_first = root.play(first)
        if set(responses) != {str(orientation[m]) for m in after_first.moves()}:
            raise ValueError("Opening proof must cover all player 2 placements")
        for second in after_first.moves():
            position = after_first.play(second)
            continuation = responses[str(orientation[second])]
            for action in continuation:
                move = inverse[action]
                legal = position.moves()
                if position.turn == 2 and legal != (move,):
                    raise ValueError("Opening proof omits a player 2 choice")
                position = position.play(move)
            if position.placed != position.players or 2 in position.present():
                raise ValueError("Opening proof does not eliminate player 2")
            checked += 1
            longest = max(longest, len(continuation))
    return {"opening_pairs": checked, "additional_plies_bound": longest}


def verify_first_player_winner_control(players):
    """Refute each claim that player 1 can force a particular rival to win."""
    root = MultiPosition.initial(players)
    checked = 0
    for first in root.moves():
        adjacent = neighbors(root.width)[first][0]
        for target in range(2, players + 1):
            position = root.play(first)
            for actor in range(2, players + 1):
                move = adjacent if actor == target else next(
                    move for move in position.moves() if move != adjacent
                )
                position = position.play(move)
            if position.turn != 1 or position.moves() != (first,):
                raise ValueError("Player 1 has an alternative to the first burst")
            after_burst = position.play(first)
            if target in after_burst.present():
                raise ValueError("The chosen rival survives the first burst")
            checked += 1
    return {
        "forced_rival_winners": [],
        "checked_opening_and_rival_pairs": checked,
    }


def verify_last_player_equilibrium(players, proof, first_denial, second_denial=None):
    """Check a winning tail and a losing continuation for every opening deviation."""
    root = MultiPosition.initial(players)
    opponents = set(range(2, players + 1))
    verify_coalition(root, first_denial, opponents, opponents)
    if players == 4:
        verify_second_player_openings(second_denial)

    route = proof["placements"]
    if len(route) != players - 1:
        raise ValueError("Expected one placement from each earlier player")
    for move in route[:-1]:
        root = root.play(move)
    symmetries = [
        mapping for mapping in transforms(root.width)
        if all(mapping[move] == move for move in route[:-1])
    ]
    replies = root.moves()
    representatives = {move: min(mapping[move] for mapping in symmetries) for move in replies}
    guards = proof["reply_guards"]
    if set(guards) != {str(move) for move in representatives.values()}:
        raise ValueError("Opening equilibrium proof omits a placement")
    for move in replies:
        representative = representatives[move]
        guard = guards[str(representative)]
        if representative != move:
            orientation = next(
                mapping for mapping in symmetries if mapping[representative] == move
            )
            guard = {
                "root": guard["root"],
                "nodes": {
                    ident: dict(record, children=[
                        dict(edge, move=orientation[edge["move"]]) for edge in record["children"]
                    ])
                    for ident, record in guard["nodes"].items()
                },
            }
        verify_safety(root.play(move), guard, players - 1)

    tail = verify_coalition(root.play(route[-1]), proof["winner"], {players}, {players})
    return {
        "possible_equilibrium_winner": players,
        "placements": route,
        "guarded_placements": len(replies),
        "tail": tail,
    }


def main():
    directory = Path(__file__).with_name("proofs") / "multiplayer"
    results = {}
    for n in (3, 4):
        players = {}
        for target in range(1, n + 1):
            path = directory / f"{n}-deny-{target}.json"
            if path.exists():
                others = set(range(1, n + 1)) - {target}
                proof = json.loads(path.read_text())
                checked = verify_coalition(
                    MultiPosition.initial(n), proof, others, others
                )
                players[target] = {
                    "can_guarantee_own_win": False,
                    "wins_in_every_equilibrium": False,
                    "some_equilibrium_winner_is_in": sorted(others),
                    **checked,
                }
            else:
                players[target] = {
                    "can_guarantee_own_win": "unresolved",
                    "wins_in_every_equilibrium": "unresolved",
                }
        path = directory / f"kingmaker-{n}.json"
        case = json.loads(path.read_text())
        p = MultiPosition.initial(n)
        for m in case["history"]:
            p = p.play(m)
        checked = verify(p, case["proof"])
        root = case["proof"]["nodes"][case["proof"]["root"]]
        assert not (root["mask"] & (1 << p.turn)) and not (root["mask"] & 1)
        choices = {
            f"{int(m)//p.width},{int(m)%p.width}": v.bit_length() - 1
            for m, v in case["outcomes"].items()
        }
        results[n] = {
            "initial_position": players,
            "player_1_control_of_rival_winners": verify_first_player_winner_control(n),
            "kingmaker": {
                "actor": p.turn,
                "alive": sorted(p.present()),
                "choices": choices,
                **checked,
            },
        }
        if n == 4:
            opening_proof = directory / "4-deny-2-openings.json"
            results[n]["player_2_elimination_after_placements"] = (
                verify_second_player_openings(json.loads(opening_proof.read_text()))
            )
        equilibrium = directory / f"{n}-last-player-equilibrium-opening.json"
        if equilibrium.exists():
            first = json.loads((directory / f"{n}-deny-1.json").read_text())
            second = json.loads(opening_proof.read_text()) if n == 4 else None
            results[n]["last_player_winning_equilibrium"] = verify_last_player_equilibrium(
                n, json.loads(equilibrium.read_text()), first, second
            )
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
