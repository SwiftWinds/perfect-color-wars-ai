import { key, legal, play, winner, adjacent } from './game.mjs';

// Keep the same orientation throughout a game so each reply stays on its
// verified line. Maps take a book square to its displayed square.
const maps = Array.from({ length: 8 }, (_, t) => adjacent.map((_, i) => {
  let r = Math.floor(i / 5), c = i % 5;
  if (t >= 4) c = 4 - c;
  for (let n = 0; n < t % 4; n++) [r, c] = [c, 4 - r];
  return r * 5 + c;
}));

export function firstMove(state, book, reply) {
  if (!state.ply) return book.entries[key(state)][1];
  // 16 is the original winning reply to center. The other four squares
  // represent the remaining symmetry classes of human placements.
  const map = maps.find(m => [16, 0, 1, 2, 7].some(i => m[i] === reply));
  const position = { ...state, board: map.map(i => state.board[i]) };
  const known = book.entries[key(position)];
  // A lost position has no winning move. The book chooses the continuation
  // with the largest remaining proof bound, giving the opponent more decisions.
  return map[known ? known[1] : search(position, book)];
}

// A human can depart from the certified second-player strategy. Search
// those positions with a deterministic budget so saved games replay exactly.
function search(root, book) {
  const moves = legal(root);
  if (moves.length === 1) return moves[0];
  let remaining = 12000, choice = moves[0], candidate;
  function score(state, depth, alpha, beta) {
    if (--remaining < 0) return 0;
    if (winner(state)) return -10000 + state.ply;
    const entry = book.entries[key(state)];
    if (entry) return entry[0] * (10000 - state.ply - entry[2]);
    if (!depth) {
      const sign = state.ply % 2 ? -1 : 1;
      return state.board.reduce((sum, v, i) =>
        sum + sign * Math.sign(v) * (8 + v * v + adjacent[i].length), 0);
    }
    let best = -Infinity;
    for (const move of legal(state)) {
      const value = -score(play(state, move).state, depth - 1, -beta, -alpha);
      if (remaining < 0) return 0;
      if (value > best) {
        best = value;
        if (state === root) candidate = move;
      }
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  }
  for (let depth = 1; depth <= 12; depth++) {
    const value = score(root, depth, -Infinity, Infinity);
    if (remaining < 0) break;
    choice = candidate;
    if (Math.abs(value) > 9000) break;
  }
  return choice;
}
