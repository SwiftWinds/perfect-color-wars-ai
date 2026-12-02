"""Verify every published multiplayer claim without running a game search."""

import json
from pathlib import Path
from multiplayer import MultiPosition, verify_coalition
from opening_search import transforms
from rational import verify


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
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
