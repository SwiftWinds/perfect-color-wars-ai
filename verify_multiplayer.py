"""Verify every published multiplayer claim without running a game search."""

import json
from pathlib import Path
from multiplayer import MultiPosition, verify_coalition
from rational import verify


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
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
