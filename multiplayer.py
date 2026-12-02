"""Three/four-player Color Wars: explicit coalitions and replayable proofs.

Players are numbered by the order of their initial placements, not UI colors.
An unproved bounded search is UNKNOWN, never a loss or a draw.
"""

from __future__ import annotations
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from functools import lru_cache
import argparse
import json
import os
import subprocess


@lru_cache(None)
def neighbors(width):
    return tuple(
        tuple(
            j
            for ok, j in (
                (i >= width, i - width),
                (i < width * (width - 1), i + width),
                (i % width > 0, i - 1),
                (i % width < width - 1, i + 1),
            )
            if ok
        )
        for i in range(width * width)
    )


def cell(owner, count):
    return (count << 3) | owner if count else 0


def owner(value):
    return value & 7


def count(value):
    return value >> 3


@dataclass(frozen=True)
class MultiPosition:
    width: int
    players: int
    board: tuple[int, ...]
    turn: int = 1
    placed: int = 0

    @classmethod
    def initial(cls, players, width=None):
        width = width or (5 if players == 2 else 7)
        if players not in (2, 3, 4) or not 2 <= width <= 9:
            raise ValueError("Expected 2–4 players and a board width of 2–9")
        return cls(width, players, (0,) * (width * width))

    def present(self):
        return {owner(v) for v in self.board if v}

    def winner(self):
        present = self.present()
        return (
            next(iter(present))
            if self.placed == self.players and len(present) == 1
            else None
        )

    def moves(self):
        if self.winner() is not None:
            return ()
        if self.placed < self.players:
            return tuple(i for i, v in enumerate(self.board) if not v)
        return tuple(i for i, v in enumerate(self.board) if owner(v) == self.turn)

    def play(self, move):
        if move not in self.moves():
            raise ValueError("Illegal multiplayer move")
        b = list(self.board)
        placed = self.placed
        if placed < self.players:
            b[move] = cell(self.turn, 3)
            placed += 1
        else:
            b[move] = cell(self.turn, count(b[move]) + 1)
            wave = {move: 1} if count(b[move]) >= 4 else {}
            while wave:
                # A wave occupies a single checkerboard parity. Its sources
                # clear without changing each other's counts.
                incoming = Counter()
                for i, pulses in wave.items():
                    for j in neighbors(self.width)[i]:
                        incoming[j] += pulses
                    b[i] = 0
                wave = {}
                for j, pulses in incoming.items():
                    previous = count(b[j])
                    b[j] = cell(self.turn, previous + pulses)
                    queued = pulses - max(0, 3 - previous)
                    if queued > 0:
                        wave[j] = queued
                if len({owner(v) for v in b if v}) == 1:
                    break
        turn = self.turn % self.players + 1
        if placed == self.players:
            present = {owner(v) for v in b if v}
            while turn not in present:
                turn = turn % self.players + 1
        return MultiPosition(self.width, self.players, tuple(b), turn, placed)

    def wire(self):
        terminal = self.winner() is not None
        if not terminal and any(count(v) > 3 for v in self.board):
            raise ValueError("Native input must be stable")
        # Victory stops after a whole wave, which can leave queued cells >= 4
        # Only ownership matters when the native solver reads a terminal board
        values = [
            0 if not v else (owner(v) - 1) * 3 + min(count(v), 3) for v in self.board
        ]
        return (
            f"{self.width} {self.players} {self.turn} {self.placed} "
            + " ".join(map(str, values))
            + "\n"
        )


def solve_coalition(
    position,
    controllers,
    goals,
    seconds=10,
    depth=96,
    max_nodes=1_000_000,
    certificate=None,
):
    """Prove controllers can force the final winner to belong to goals.

    Other players cooperate adversarially. For an individual forced-win proof,
    pass controllers={p}, goals={p}. To prove opponents can deny p a win by
    forcing some other winner, pass the complement for both arguments.
    """
    cmask = sum(1 << (p - 1) for p in controllers)
    gmask = sum(1 << (p - 1) for p in goals)
    exe = Path(__file__).with_name("native") / "multiplayer"
    command = [
        str(exe),
        str(seconds),
        str(depth),
        str(max_nodes),
        str(cmask),
        str(gmask),
    ]
    if certificate is not None:
        command.append(str(certificate))
    try:
        result = subprocess.run(
            command,
            input=position.wire(),
            text=True,
            capture_output=True,
            timeout=seconds + 20,
            check=True,
        )
    except subprocess.TimeoutExpired:
        return {"status": "UNKNOWN", "reason": "external wall-clock limit"}
    return json.loads(result.stdout)


def solve_dfpn(
    position,
    controllers,
    goals,
    seconds=30,
    depth=128,
    table_bits=20,
    certificate=None,
    bidirectional=False,
):
    """Bounded-memory exact search; a horizon disproof remains UNKNOWN.

    Unlike the graph search's node cap, table_bits selects 2**table_bits
    cache slots. Eviction only loses speed, never changes a proof.
    Bidirectional mode can also return OPPONENT_PROVEN with a certificate
    for the complementary controllers and goals.
    """
    allowed = set(range(1, position.players + 1))
    if (
        not controllers
        or not goals
        or not set(controllers) <= allowed
        or not set(goals) <= allowed
    ):
        raise ValueError(
            "Controllers and goals must be nonempty sets of existing players"
        )
    exe = Path(__file__).with_name("native") / "dfpn"
    command = [
        str(exe),
        str(seconds),
        str(depth),
        str(table_bits),
        str(sum(1 << (p - 1) for p in controllers)),
        str(sum(1 << (p - 1) for p in goals)),
    ]
    if certificate is not None or bidirectional:
        command.append(str(certificate) if certificate is not None else "-")
    if bidirectional:
        command.append("dual")
    try:
        result = subprocess.run(
            command,
            input=position.wire(),
            text=True,
            capture_output=True,
            timeout=seconds + 140,
            check=True,
        )
    except subprocess.TimeoutExpired:
        return {"status": "UNKNOWN", "reason": "external wall-clock limit"}
    return json.loads(result.stdout)


def solve_retained(
    position,
    target,
    directory,
    seconds=30,
    depth=256,
    table_bits=23,
    import_cache=None,
    import_executable=None,
    seed_endgames=False,
):
    """Retain every visited state and verify any completed terminal/safety proof."""
    if target not in range(1, position.players + 1):
        raise ValueError("Target must identify an existing player")
    if bool(import_cache) != bool(import_executable):
        raise ValueError("Import needs both the checkpoint and its original executable")
    if seed_endgames and target != position.players:
        raise ValueError("Endgame seeds currently support the last player only")
    directory = Path(directory).resolve()
    environment = dict(os.environ)
    environment.pop("CW_ENDGAME_SEEDS", None)
    seeded = 0
    if seed_endgames:
        from endgame_seeds import write

        directory.mkdir(parents=True, exist_ok=True)
        seeds = directory / "endgames.txt"
        seeded = write(seeds, position.players, position.width)
        environment["CW_ENDGAME_SEEDS"] = str(seeds)
    command = [
        str(Path(__file__).resolve().parent / "native" / "retained"),
        str(seconds),
        str(depth),
        str(table_bits),
        str(target),
        str(directory),
    ]
    if import_cache:
        command.extend((str(import_cache), str(import_executable)))
    try:
        run = subprocess.run(
            command,
            input=position.wire(),
            text=True,
            capture_output=True,
            timeout=seconds + 300,
            check=True,
            env=environment,
        )
    except subprocess.TimeoutExpired:
        return {"status": "UNKNOWN", "reason": "external wall-clock limit"}
    events = [json.loads(line) for line in run.stdout.splitlines()]
    result = events[-1]
    result["cache_directory"] = str(directory)
    if seed_endgames:
        result["verified_endgame_seeds"] = seeded
    if result["status"] in ("PROVEN", "DENIED"):
        proof = json.loads((directory / "proof.json").read_text())
        if result["status"] == "PROVEN":
            checked = verify_coalition(position, proof, {target}, {target})
        else:
            from safety import verify_safety

            checked = verify_safety(position, proof, target)
        result.update(checked)
    return result


def verify_coalition(position, proof, controllers, goals):
    """Independent, complete check of a finite winning strategy DAG."""
    contexts = {}
    done = set()
    visiting = set()
    ranks = {}

    def visit(ident, p):
        ident = str(ident)
        if ident in contexts and contexts[ident] != p:
            raise ValueError("Proof position mismatch")
        contexts[ident] = p
        if ident in visiting:
            raise ValueError("Cyclic proof")
        if ident in done:
            return ranks[ident]
        visiting.add(ident)
        children = proof["nodes"][ident]["children"]
        winner = p.winner()
        if winner is not None:
            if children or winner not in goals:
                raise ValueError("Wrong terminal winner")
            rank = 0
        else:
            choices = [c["move"] for c in children]
            legal = p.moves()
            if p.turn in controllers:
                if len(choices) != 1 or choices[0] not in legal:
                    raise ValueError("Illegal controller choice")
            elif len(choices) != len(legal) or set(choices) != set(legal):
                raise ValueError("Missing adversarial reply")
            rank = 1 + max(visit(c["id"], p.play(c["move"])) for c in children)
        ranks[ident] = rank
        visiting.remove(ident)
        done.add(ident)
        return rank

    bound = visit(proof["root"], position)
    return {"verified_nodes": len(done), "plies_bound": bound}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--players", type=int, choices=(2, 3, 4))
    parser.add_argument("--case", choices=("kingmaker-3", "kingmaker-4"))
    parser.add_argument("--equilibrium", action="store_true")
    parser.add_argument("--width", type=int)
    parser.add_argument(
        "--moves", default="", help="Comma-separated zero-based cell indices"
    )
    parser.add_argument("--target", type=int, default=1)
    parser.add_argument("--deny", action="store_true")
    parser.add_argument("--seconds", type=float, default=30)
    parser.add_argument("--depth", type=int, default=96)
    parser.add_argument("--max-nodes", type=int, default=1_000_000)
    parser.add_argument(
        "--method", choices=("graph", "dfpn", "retained"), default="graph"
    )
    parser.add_argument("--table-bits", type=int, default=20)
    parser.add_argument("--bidirectional", action="store_true")
    parser.add_argument("--certificate", type=Path)
    parser.add_argument("--cache-directory", type=Path)
    parser.add_argument("--import-cache", type=Path)
    parser.add_argument("--import-executable", type=Path)
    parser.add_argument("--seed-endgames", action="store_true")
    args = parser.parse_args()
    if args.case:
        from rational import verify

        file = Path(__file__).with_name("proofs") / "multiplayer" / f"{args.case}.json"
        case = json.loads(file.read_text())
        p = MultiPosition.initial(case["players"])
        for m in case["history"]:
            p = p.play(m)
        checked = verify(p, case["proof"])
        outcomes = {
            f"({int(m)//p.width}, {int(m)%p.width})": mask.bit_length() - 1
            for m, mask in case["outcomes"].items()
        }
        print(
            json.dumps(
                {
                    "players": p.players,
                    "turn": p.turn,
                    "alive": sorted(p.present()),
                    "verified": checked,
                    "move_to_winner": outcomes,
                },
                indent=2,
            )
        )
        return
    if args.players is None:
        parser.error("--players is required unless --case is used")
    if not 1 <= args.target <= args.players:
        parser.error("--target must identify an existing player")
    if args.bidirectional and (args.method != "dfpn" or args.equilibrium):
        parser.error("--bidirectional requires --method dfpn without --equilibrium")
    if args.seed_endgames and args.method != "retained":
        parser.error("--seed-endgames requires --method retained")
    p = MultiPosition.initial(args.players, args.width)
    if args.moves:
        for m in args.moves.split(","):
            p = p.play(int(m))
    if args.method == "retained":
        if (
            args.equilibrium
            or args.deny
            or args.certificate
            or not args.cache_directory
        ):
            parser.error(
                "retained search needs --cache-directory and writes its own proof.json"
            )
        result = solve_retained(
            p,
            args.target,
            args.cache_directory,
            args.seconds,
            args.depth,
            args.table_bits,
            args.import_cache,
            args.import_executable,
            args.seed_endgames,
        )
        print(json.dumps(result))
        return
    if args.equilibrium:
        result = solve_equilibrium(
            p, args.target, args.seconds, args.depth, args.max_nodes, args.certificate
        )
        if result["status"] == "PROVEN" and args.certificate:
            result.update(
                verify_equilibrium(
                    p, json.loads(args.certificate.read_text()), args.target
                )
            )
        print(json.dumps(result))
        return
    targets = {args.target}
    if args.deny:
        targets = set(range(1, args.players + 1)) - targets
    if args.method == "dfpn":
        result = solve_dfpn(
            p,
            targets,
            targets,
            args.seconds,
            args.depth,
            args.table_bits,
            args.certificate,
            bidirectional=args.bidirectional,
        )
    else:
        result = solve_coalition(
            p,
            targets,
            targets,
            args.seconds,
            args.depth,
            args.max_nodes,
            args.certificate,
        )
    if result["status"] == "OPPONENT_PROVEN":
        targets = set(range(1, args.players + 1)) - targets
    if result["status"] in ("PROVEN", "OPPONENT_PROVEN") and args.certificate:
        result.update(
            verify_coalition(
                p, json.loads(args.certificate.read_text()), targets, targets
            )
        )
    print(json.dumps(result))


def solve_equilibrium(
    position, target, seconds=30, depth=128, max_nodes=3000000, certificate=None
):
    exe = Path(__file__).with_name("native") / "equilibrium"
    command = [
        str(exe),
        str(seconds),
        str(depth),
        str(max_nodes),
        str(1 << (target - 1)),
    ]
    if certificate is not None:
        command.append(str(certificate))
    lemmas = (
        Path(__file__).with_name("proofs")
        / "multiplayer"
        / f"{position.players}-lemmas.txt"
    )
    if lemmas.exists():
        if certificate is None:
            command.append("-")
        command.append(str(lemmas))
    try:
        result = subprocess.run(
            command,
            input=position.wire(),
            text=True,
            capture_output=True,
            timeout=seconds + 20,
            check=True,
        )
    except subprocess.TimeoutExpired:
        return {"status": "UNKNOWN", "reason": "external wall-clock limit"}
    return json.loads(result.stdout)


def verify_equilibrium(position, proof, target, *, lemma_book=None):
    """Check a finite backward-induction witness, including every losing actor's alternatives."""
    seen = {}
    visiting = set()
    ranks = {}
    all_players = (1 << position.players) - 1
    from coalition_lemmas import normalized_mask, key as lemma_key, validate

    lemmas = {}
    if any(n.get("lemma") for n in proof["nodes"].values()):
        if lemma_book is None:
            path = Path(__file__).with_name("proofs") / "multiplayer" / "lemmas.json"
            lemma_book = json.loads(path.read_text())
        lemmas = lemma_book
        validate(lemmas)

    def covered_by_lemma(position, mask):
        # A coalition witness gives a possible winner in its own set and
        # therefore also in any larger set of acceptable winners.
        submask = mask
        while submask:
            if lemma_key(position, submask) in lemmas:
                return True
            submask = (submask - 1) & mask
        return False

    def visit(ident, p, mask, kind):
        mask = normalized_mask(p, mask)
        ident = str(ident)
        context = p, mask, kind
        if ident in seen:
            if seen[ident] != context:
                raise ValueError("Equilibrium context mismatch")
            return ranks[ident]
        if ident in visiting:
            raise ValueError("Cyclic equilibrium proof")
        visiting.add(ident)
        node = proof["nodes"][ident]
        if node["mask"] != mask or node["kind"] != kind:
            raise ValueError("Wrong equilibrium query")
        children = node["children"]
        winner = p.winner()
        if node.get("lemma"):
            if children or kind or not covered_by_lemma(p, mask):
                raise ValueError("Unverified coalition lemma")
            rank = 0
        elif winner is not None:
            if children or kind or not (mask & (1 << (winner - 1))):
                raise ValueError("Wrong equilibrium terminal")
            rank = 0
        else:
            actor = 1 << (p.turn - 1)
            multiple = bool(mask & (mask - 1))
            is_or = bool(kind or multiple or mask & actor)
            expected = {}

            def expect(m, child, mask, kind):
                expected[(m, normalized_mask(child, mask), kind)] = child

            if not kind and multiple:
                for q in range(p.players):
                    if mask & (1 << q):
                        expect(-1, p, 1 << q, 0)
            elif kind or mask & actor:
                for m in p.moves():
                    expect(m, p.play(m), mask, 0)
            else:
                expect(-1, p, mask, 1)
                for m in p.moves():
                    expect(m, p.play(m), all_players ^ actor, 0)
            actual = []
            for child in children:
                desc = proof["nodes"][str(child["id"])]
                actual.append((child["move"], desc["mask"], desc["kind"]))
            if is_or:
                if len(actual) != 1 or actual[0] not in expected:
                    raise ValueError("Invalid equilibrium choice")
            elif len(actual) != len(expected) or set(actual) != set(expected):
                raise ValueError("Unverified profitable deviation")
            rank = max(
                visit(child["id"], expected[key], key[1], key[2]) + (key[0] >= 0)
                for child, key in zip(children, actual)
            )
        visiting.remove(ident)
        seen[ident] = context
        ranks[ident] = rank
        return rank

    bound = visit(proof["root"], position, 1 << (target - 1), 0)
    return {"verified_nodes": len(seen), "plies_bound": None if lemmas else bound}


if __name__ == "__main__":
    main()
