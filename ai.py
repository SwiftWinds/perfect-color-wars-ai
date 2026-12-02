"""Strict AI: returns a move only after its outcome is proved."""

from solver import Outcome, Position, UnsolvedPosition, solve


def get_ai_move(game, seconds=10, max_depth=100):
    result = solve(Position.from_game(game), seconds=seconds, max_depth=max_depth)
    if result.outcome == Outcome.UNKNOWN:
        raise UnsolvedPosition(
            f"No optimal move proved in {result.seconds:.2f}s "
            f"({result.nodes} nodes, completed depth {result.depth}). "
            "Increase the search budget; this position is not solved."
        )
    if result.move is None:
        raise ValueError("The game is already over")
    return result.move
