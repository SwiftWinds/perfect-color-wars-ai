import json
from pathlib import Path
import tempfile
import unittest
from multiplayer import MultiPosition, cell, verify_coalition
from safety import solve_safety, verify_safety


class SafetyTests(unittest.TestCase):
    def test_terminal_backed_results(self):
        for players in (2, 3, 4):
            root = MultiPosition.initial(players, 2)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "proof.json"
                result = solve_safety(root, players, 3, 100000, path)
                proof = json.loads(path.read_text())
                if players == 2:
                    self.assertEqual(result["status"], "FORCED_WIN")
                    verify_coalition(root, proof, {players}, {players})
                else:
                    self.assertEqual(result["status"], "DENIED")
                    verify_safety(root, proof, players)

    def test_against_complete_small_game_graph(self):
        import random

        rng = random.Random(1948)
        for players in (2, 3, 4):
            for length in range(5):
                root = MultiPosition.initial(players, 2)
                for _ in range(length):
                    if root.winner():
                        break
                    root = root.play(rng.choice(root.moves()))
                graph = {}
                pending = [root]
                while pending:
                    node = pending.pop()
                    if node in graph:
                        continue
                    children = [node.play(move) for move in node.moves()]
                    graph[node] = children
                    pending.extend(child for child in children if child not in graph)
                winning = {node for node in graph if node.winner() == players}
                changed = True
                while changed:
                    changed = False
                    for node, children in graph.items():
                        if node in winning or node.winner():
                            continue
                        won = (
                            any(child in winning for child in children)
                            if node.turn == players
                            else all(child in winning for child in children)
                        )
                        if won:
                            winning.add(node)
                            changed = True
                with tempfile.TemporaryDirectory() as folder:
                    path = Path(folder) / "proof.json"
                    result = solve_safety(root, players, 3, 100000, path)
                    self.assertEqual(
                        result["status"], "FORCED_WIN" if root in winning else "DENIED"
                    )
                    proof = json.loads(path.read_text())
                    if root in winning:
                        verify_coalition(root, proof, {players}, {players})
                    else:
                        verify_safety(root, proof, players)

    def test_elimination_invariant(self):
        root = MultiPosition(2, 3, (cell(1, 1), 0, 0, cell(2, 1)), 1, 3)
        proof = {"root": "0", "nodes": {"0": {"eliminated": True, "children": []}}}
        checked = verify_safety(root, proof, 3)
        self.assertEqual(checked["elimination_leaves"], 1)
        self.assertFalse(checked["termination_proved"])
        with self.assertRaises(ValueError):
            verify_safety(root, proof, 1)
        with self.assertRaises(ValueError):
            verify_safety(MultiPosition.initial(3, 2), proof, 3)

    def test_missing_target_move_rejected(self):
        root = MultiPosition.initial(3, 2)
        proof = {"root": "0", "nodes": {"0": {"children": []}}}
        with self.assertRaises(ValueError):
            verify_safety(root, proof, 1)


if __name__ == "__main__":
    unittest.main()
