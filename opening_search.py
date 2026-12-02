"""Resume exact searches over symmetry-distinct initial placements.

A verified opponent win from any prefix immediately proves a root denial:
all moves before the target's first turn belong to the opposing coalition.
A target win from just one prefix is not a root forced-win proof.
"""

from __future__ import annotations
import argparse
import itertools
import json
from pathlib import Path
import random
import subprocess
from multiplayer import MultiPosition, verify_coalition


def transforms(width):
    maps = []
    for t in range(8):
        mapping = []
        for i in range(width * width):
            r, c = divmod(i, width)
            if t >= 4:
                c = width - 1 - c
            for _ in range(t % 4):
                r, c = c, width - 1 - r
            mapping.append(r * width + c)
        maps.append(tuple(mapping))
    return maps


def opening_prefixes(width, length):
    maps = transforms(width)
    representatives = set()
    for prefix in itertools.permutations(range(width * width), length):
        representative = min(tuple(m[i] for i in prefix) for m in maps)
        representatives.add(representative)
    result = sorted(representatives)
    random.Random(20261202).shuffle(result)
    return result


def wrap_prefix(proof, prefix):
    result = {"root": "opening-0", "nodes": dict(proof["nodes"])}
    for index, move in enumerate(prefix):
        child = f"opening-{index + 1}" if index + 1 < len(prefix) else proof["root"]
        result["nodes"][f"opening-{index}"] = {
            "children": [{"move": move, "id": child}]
        }
    return result


def prepare(players, target, directory, width=7):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    prefixes = opening_prefixes(width, target - 1)
    root = MultiPosition.initial(players, width)
    states = []
    lines = []
    for index, prefix in enumerate(prefixes):
        position = root
        for move in prefix:
            position = position.play(move)
        states.append(position)
        lines.append(f"j{index} {position.wire()}")
    text = "".join(lines)
    path = directory / "jobs.txt"
    if path.exists() and path.read_text() != text:
        raise ValueError("Directory belongs to a different opening manifest")
    path.write_text(text)
    (directory / "openings.json").write_text(json.dumps(prefixes))
    return prefixes, states


def run(
    players,
    target,
    directory,
    seconds,
    depth,
    bits,
    stop=True,
    width=7,
    executable=None,
):
    directory = Path(directory).resolve()
    prefixes, states = prepare(players, target, directory, width)
    root = MultiPosition.initial(players, width)
    others = set(range(1, players + 1)) - {target}
    command = [
        str(
            Path(executable).resolve()
            if executable
            else Path(__file__).resolve().parent / "native" / "batch"
        ),
        str(seconds),
        str(depth),
        str(bits),
        str(target),
        str(directory),
        str(int(stop)),
    ]
    with (directory / "jobs.txt").open() as source, (directory / "events.jsonl").open(
        "a"
    ) as log:
        process = subprocess.Popen(
            command, stdin=source, stdout=subprocess.PIPE, text=True
        )
        for line in process.stdout:
            log.write(line)
            log.flush()
            event = json.loads(line)
            if event.get("status") in ("PROVEN", "OPPONENT_PROVEN"):
                index = int(event["job"][1:])
                proof = json.loads((directory / f"j{index}.json").read_text())
                team = {target} if event["status"] == "PROVEN" else others
                checked = verify_coalition(states[index], proof, team, team)
                event["verified"] = checked
                event["prefix"] = prefixes[index]
                if event["status"] == "OPPONENT_PROVEN":
                    wrapped = wrap_prefix(proof, prefixes[index])
                    event["root_verified"] = verify_coalition(
                        root, wrapped, others, others
                    )
                    (directory / f"root-deny-{target}.json").write_text(
                        json.dumps(wrapped)
                    )
                with (directory / "verified.jsonl").open("a") as verified:
                    verified.write(json.dumps(event) + "\n")
                print(json.dumps(event), flush=True)
            elif "event" in event:
                print(line, end="", flush=True)
        returncode = process.wait()
        if returncode:
            raise subprocess.CalledProcessError(returncode, command)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--players", type=int, choices=(3, 4), required=True)
    parser.add_argument("--target", type=int, choices=(3, 4), required=True)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--seconds", type=float, default=3600)
    parser.add_argument("--depth", type=int, default=256)
    parser.add_argument("--table-bits", type=int, default=20)
    parser.add_argument("--executable", type=Path)
    args = parser.parse_args()
    if args.target > args.players:
        parser.error("Target must exist")
    run(
        args.players,
        args.target,
        args.directory,
        args.seconds,
        args.depth,
        args.table_bits,
        executable=args.executable,
    )


if __name__ == "__main__":
    main()
