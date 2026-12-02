import json
from pathlib import Path
import random
import subprocess
import tempfile
import unittest
from multiplayer import (
    MultiPosition,
    cell,
    count,
    owner,
    solve_coalition,
    solve_dfpn,
    verify_coalition,
)
from game import Game


class MultiplayerTests(unittest.TestCase):
    def test_two_player_projection(self):
        rng = random.Random(712)
        for _ in range(20):
            g = Game()
            p = MultiPosition.initial(2)
            for _ in range(100):
                self.assertEqual(set(g.possible_next_moves()), set(p.moves()))
                if not p.moves():
                    break
                move = rng.choice(p.moves())
                g.play(move)
                p = p.play(move)
                expected = tuple(
                    cell(1 if v > 0 else 2, abs(v)) if v else 0 for v in g._board
                )
                self.assertEqual(p.board, expected)

    def test_eliminated_players_are_skipped(self):
        p = MultiPosition.initial(3)
        for m in (0, 1, 48):
            p = p.play(m)
        p = p.play(0)
        self.assertEqual(p.present(), {1, 3})
        self.assertEqual(p.turn, 3)

    def test_large_cascade_preserves_every_pulse(self):
        board = (cell(1, 3),) * 79 + (cell(3, 3), cell(2, 3))
        p = MultiPosition(9, 3, board, turn=1, placed=3).play(0)
        self.assertEqual(p.winner(), 1)
        self.assertEqual(count(p.board[-1]), 12_873)
        self.assertEqual(max(map(count, p.board)), 9_225_240)

    def test_native_transitions(self):
        exe = Path("native/multiplayer")
        if not exe.exists():
            self.skipTest("Build native/multiplayer")
        rng = random.Random(169)
        for n in (3, 4):
            p = MultiPosition.initial(n)
            for _ in range(65):
                if p.winner():
                    p = MultiPosition.initial(n)
                output = subprocess.check_output(
                    [str(exe), "5", "10", "10000", "1", "1", "children"],
                    input=p.wire(),
                    text=True,
                )
                got = {}
                for line in output.splitlines():
                    m, turn, placed, winner, *values = map(int, line.split())
                    got[m] = (turn, placed, winner, tuple(values))
                self.assertEqual(set(got), set(p.moves()))
                for m in p.moves():
                    child = p.play(m)
                    turn, placed, winner, board = got[m]
                    self.assertEqual(winner, child.winner() or 0)
                    self.assertEqual(placed, child.placed)
                    if not winner:
                        self.assertEqual(turn, child.turn)
                        self.assertEqual(
                            board,
                            tuple(
                                0 if not v else (owner(v) - 1) * 3 + count(v)
                                for v in child.board
                            ),
                        )
                p = p.play(rng.choice(p.moves()))

    def test_coalition_proof_and_rejected_missing_opponent_move(self):
        if not Path("native/multiplayer").exists():
            self.skipTest("Build native/multiplayer")
        p = MultiPosition.initial(3)
        for m in (0, 1, 7):
            p = p.play(m)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "proof.json"
            result = solve_coalition(
                p, {1}, {1}, seconds=5, depth=4, max_nodes=10000, certificate=path
            )
            self.assertEqual(result["status"], "PROVEN")
            proof = json.loads(path.read_text())
            self.assertGreater(
                verify_coalition(p, proof, {1}, {1})["verified_nodes"], 1
            )
            proof["nodes"][str(proof["root"])]["children"] = []
            with self.assertRaises(ValueError):
                verify_coalition(p, proof, {1}, {1})

    def test_native_duplicate_pulses_under_all_board_symmetries(self):
        from opening_search import transforms

        cells = [
            (10, 2, 3), (11, 2, 2), (12, 4, 3), (13, 3, 3),
            (17, 2, 3), (18, 3, 3), (19, 4, 2), (20, 4, 3),
            (24, 1, 3), (47, 2, 1),
        ]
        exe = Path("native/multiplayer")
        if not exe.exists():
            self.skipTest("Build native/multiplayer")
        for mapping in transforms(7):
            board = [0] * 49
            for index, player, pieces in cells:
                board[mapping[index]] = cell(player, pieces)
            start = MultiPosition(7, 4, tuple(board), 1, 4)
            expected = start.play(mapping[24])
            self.assertEqual(expected.board[mapping[25]], cell(1, 2))
            self.assertEqual(expected.present(), {1, 2})
            output = subprocess.check_output(
                [str(exe), "5", "10", "10000", "1", "1", "children"],
                input=start.wire(),
                text=True,
            )
            move, turn, placed, winner, *values = map(int, output.split())
            self.assertEqual((move, turn, placed, winner), (mapping[24], 2, 4, 0))
            self.assertEqual(values, list(map(int, expected.wire().split()[4:])))


class DepthFirstSearchTests(unittest.TestCase):
    def test_small_boards_against_exhaustive_game_tree(self):
        from functools import lru_cache

        rng = random.Random(81033)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "proof.json"
            for players in (2, 3, 4):
                for sample in range(8):
                    p = MultiPosition.initial(players, 2)
                    for _ in range(sample % 4):
                        if p.winner():
                            break
                        p = p.play(rng.choice(p.moves()))
                    goals = {players} if sample % 2 else set(range(1, players))
                    depth = 1 + sample % 6

                    @lru_cache(None)
                    def exhaustive(position, remaining):
                        winner = position.winner()
                        if winner is not None:
                            return winner in goals
                        if not remaining:
                            return False
                        children = (
                            exhaustive(position.play(m), remaining - 1)
                            for m in position.moves()
                        )
                        return (
                            any(children) if position.turn in goals else all(children)
                        )

                    expected = exhaustive(p, depth)
                    result = solve_dfpn(
                        p,
                        goals,
                        goals,
                        seconds=3,
                        depth=depth,
                        table_bits=10,
                        certificate=path,
                    )
                    self.assertEqual(result["status"] == "PROVEN", expected)
                    self.assertEqual(result["bounded_disproof"], not expected)
                    if expected:
                        verified = verify_coalition(
                            p, json.loads(path.read_text()), goals, goals
                        )
                        self.assertLessEqual(verified["plies_bound"], depth)

    def test_bidirectional_search_proves_either_side(self):
        from functools import lru_cache

        rng = random.Random(921)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "dual.json"
            for players in (2, 3, 4):
                for sample in range(8):
                    p = MultiPosition.initial(players, 2)
                    for _ in range(sample % 4):
                        if p.winner():
                            break
                        p = p.play(rng.choice(p.moves()))
                    team = {players}
                    depth = sample + 1

                    @lru_cache(None)
                    def exact(position, remaining):
                        if position.winner():
                            return 1 if position.winner() in team else -1
                        if not remaining:
                            return 0
                        values = [
                            exact(position.play(m), remaining - 1)
                            for m in position.moves()
                        ]
                        return max(values) if position.turn in team else min(values)

                    expected = exact(p, depth)
                    result = solve_dfpn(
                        p,
                        team,
                        team,
                        seconds=3,
                        depth=depth,
                        table_bits=10,
                        certificate=path,
                        bidirectional=True,
                    )
                    self.assertEqual(
                        result["status"],
                        {0: "UNKNOWN", 1: "PROVEN", -1: "OPPONENT_PROVEN"}[expected],
                    )
                    if expected:
                        winners = (
                            team if expected == 1 else set(range(1, players + 1)) - team
                        )
                        checked = verify_coalition(
                            p, json.loads(path.read_text()), winners, winners
                        )
                        self.assertLessEqual(checked["plies_bound"], depth)

    def test_opposite_proof_survives_horizon_blocked_goal(self):
        # Player 2 cannot win in this horizon, but player 1 can force a win
        # in three plies. A blocked player-2 branch must not stop both searches.
        position = MultiPosition(3, 2, (0, 18, 25, 10, 17, 0, 0, 9, 9), 1, 2)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "proof.json"
            result = solve_dfpn(
                position,
                {2},
                {2},
                seconds=3,
                depth=3,
                table_bits=10,
                certificate=path,
                bidirectional=True,
            )
            self.assertEqual(result["status"], "OPPONENT_PROVEN")
            checked = verify_coalition(position, json.loads(path.read_text()), {1}, {1})
            self.assertEqual(checked["plies_bound"], 3)

    def test_frontier_preserves_unplaced_players(self):
        from rational import analyze, verify

        for players in (3, 4):
            root = MultiPosition.initial(players)
            proof = analyze(root, depth=0)
            self.assertEqual(verify(root, proof)["mask"], (1 << (players + 1)) - 1)


class RationalOutcomeTests(unittest.TestCase):
    def test_player_1_cannot_force_a_rival_to_win_from_empty_board(self):
        from verify_multiplayer import verify_first_player_winner_control

        for players, cases in ((3, 98), (4, 147)):
            with self.subTest(players=players):
                self.assertEqual(
                    verify_first_player_winner_control(players),
                    {"forced_rival_winners": [], "checked_opening_and_rival_pairs": cases},
                )

    def test_opening_elimination_certificate_covers_all_pairs(self):
        from verify_multiplayer import verify_second_player_openings

        path = Path("proofs/multiplayer/4-deny-2-openings.json")
        proof = json.loads(path.read_text())
        self.assertEqual(
            verify_second_player_openings(proof),
            {"opening_pairs": 2352, "additional_plies_bound": 6},
        )
        del proof["plans"]["0"]["48"]
        with self.assertRaisesRegex(ValueError, "cover all player 2 placements"):
            verify_second_player_openings(proof)

    def test_single_winner_lemma_also_covers_a_larger_winner_set(self):
        from coalition_lemmas import canonical, key
        from multiplayer import verify_equilibrium

        position = MultiPosition(2, 3, (cell(2, 3), cell(1, 1), cell(3, 1), 0), 1, 3)
        child = position.play(1)
        self.assertEqual(child.play(0).winner(), 2)
        board, transform = canonical(child)
        book = {key(child, 2): [transform[0], 1]}
        with tempfile.TemporaryDirectory() as folder:
            seed = Path(folder) / "lemma.txt"
            seed.write_text("2 3 2 " + " ".join(map(str, board)) + "\n")
            proof = Path(folder) / "proof.json"
            run = subprocess.run(
                ["native/equilibrium", "2", "1", "1000", "2", str(proof), str(seed)],
                input=position.wire(),
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertEqual(json.loads(run.stdout)["status"], "PROVEN")
            certificate = json.loads(proof.read_text())
            self.assertTrue(any(n["mask"] == 6 and n.get("lemma")
                                for n in certificate["nodes"].values()))
            verify_equilibrium(position, certificate, 2, lemma_book=book)
            with self.assertRaisesRegex(ValueError, "Unverified coalition lemma"):
                verify_equilibrium(position, certificate, 2, lemma_book={})

    def test_recorded_three_player_wave(self):
        fixture = json.loads(Path("fixtures/iphone-three-wave.json").read_text())
        p = MultiPosition(
            7, 3, tuple(cell(o, v) for o, v in fixture["before"]), fixture["actor"], 3
        )
        result = p.play(fixture["matches"]["legacy"][0])
        self.assertEqual(
            [(owner(v), count(v)) for v in result.board],
            [tuple(v) for v in fixture["after"]],
        )

    def test_live_multiplayer_openings_and_reactions(self):
        fixture = json.loads(Path("fixtures/live-multiplayer-3.5.1.json").read_text())

        def board(rows):
            return tuple(
                0 if value == ".." else cell(int(value[0]), int(value[1]))
                for row in rows
                for value in row.split()
            )

        for match in fixture["matches"]:
            with self.subTest(players=match["players"]):
                position = MultiPosition.initial(match["players"])
                for move in match["opening_and_moves"]:
                    position = position.play(move)
                self.assertEqual(position.turn, match["actor"])
                self.assertEqual(position.board, board(match["before"]))
                if match["players"] == 4:
                    self.assertNotIn(17, position.moves())
                following = position.play(match["move"])
                self.assertEqual(following.board, board(match["after"]))
                self.assertEqual(following.turn, match["next_actor"])

    def test_reachable_kingmakers_and_all_choices(self):
        from rational import verify

        for n in (3, 4):
            data = json.loads(
                Path(f"proofs/multiplayer/kingmaker-{n}.json").read_text()
            )
            p = MultiPosition.initial(n)
            for m in data["history"]:
                p = p.play(m)
            self.assertEqual(p.turn, 1)
            self.assertEqual(set(map(int, data["outcomes"])), set(p.moves()))
            result = verify(p, data["proof"])
            self.assertEqual(result["mask"], (1 << 2) | (1 << 3))
            broken = json.loads(json.dumps(data["proof"]))
            broken["nodes"][broken["root"]]["children"].pop()
            with self.assertRaises(ValueError):
                verify(p, broken)

    def test_equilibrium_certificate(self):
        from multiplayer import solve_equilibrium, verify_equilibrium

        if not Path("native/equilibrium").exists():
            self.skipTest("Build native/equilibrium")
        data = json.loads(Path("proofs/multiplayer/kingmaker-3.json").read_text())
        p = MultiPosition.initial(3)
        for m in data["history"]:
            p = p.play(m)
        for winner in (2, 3):
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "equilibrium.json"
                result = solve_equilibrium(
                    p, winner, seconds=2, depth=8, max_nodes=10000, certificate=path
                )
                self.assertEqual(result["status"], "PROVEN")
                self.assertGreater(
                    verify_equilibrium(p, json.loads(path.read_text()), winner)[
                        "verified_nodes"
                    ],
                    1,
                )

    def test_stated_no_guarantee_certificates(self):
        for n, target in ((3, 1), (3, 2), (4, 1)):
            proof = json.loads(
                Path(f"proofs/multiplayer/{n}-deny-{target}.json").read_text()
            )
            others = set(range(1, n + 1)) - {target}
            self.assertGreater(
                verify_coalition(MultiPosition.initial(n), proof, others, others)[
                    "verified_nodes"
                ],
                1,
            )


if __name__ == "__main__":
    unittest.main()
