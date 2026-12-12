// Iterative deepening for the optional evaluation bar. The move-making
// worker has a separate clock. A score at the horizon is always an estimate.
import { pack, step } from './exact.mjs';
import { legal, play, winner } from './game.mjs';
import { tileValue } from './evaluation.mjs';

function estimate({ own, lo, hi }) {
  let net = 0, total = 0;
  for (let bits = lo | hi; bits; bits &= bits - 1) {
    const bit = bits & -bits;
    const dots = (lo & bit ? 1 : 0) + (hi & bit ? 2 : 0);
    const value = tileValue(31 - Math.clz32(bit), dots);
    net += own & bit ? value : -value;
    total += value;
  }
  return net / total;
}

// A terminal score is separated from all estimates [-1,1]. Extra depth
// left over rewards the quickest win against the longest possible defense.
// The root is always searched with a full window. A nonterminal leaf can
// never supply a mate score, even if it has a known strategy-book bound.
const mate = 2;
export function* analyze(state, second) {
  if (winner(state)) return;
  const humanToMove = state.ply % 2 === Number(second);
  const root = state.ply < 2 ? state : pack(state);
  // Keep memory bounded even when the same board is left open for hours.
  // Verify all 75 bits before using a hit. Only equal horizons share scores.
  const table = new Array(1 << 17);

  function search(s, depth, alpha, beta) {
    // Placement turns allow empty tiles instead of moves on owned ones.
    if (s.board) {
      if (!depth) return 0;
      for (const move of legal(s)) {
        const child = play(s, move).state;
        const next = child.ply === 2 ? pack(child) : child;
        alpha = Math.max(alpha, -search(next, depth - 1, -beta, -alpha));
        if (alpha >= beta) break;
      }
      return alpha;
    }

    if (!s.own) return -mate - depth;
    if (!depth) return estimate(s);
    const slot = (Math.imul(s.own, 0x9e3779b1) ^ Math.imul(s.lo, 0x85ebca6b) ^
      Math.imul(s.hi, 0xc2b2ae35)) >>> 15;
    const entry = table[slot];
    let preferred = 0;
    if (entry && entry.own === s.own && entry.lo === s.lo && entry.hi === s.hi) {
      preferred = entry.move;
      if (entry.depth === depth && (!entry.bound ||
          (entry.bound === 1 && entry.score >= beta) ||
          (entry.bound === -1 && entry.score <= alpha))) return entry.score;
    }

    const start = alpha;
    let score = -Infinity, move = 0, remaining = s.own;
    while (remaining) {
      // Try the previous iteration's best move, then bursts, then quiet moves.
      const choices = preferred || (remaining & s.hi & s.lo) || remaining;
      const bit = choices & -choices;
      remaining ^= bit;
      preferred = 0;
      const child = step(s, 31 - Math.clz32(bit));
      const value = -search(child, depth - 1, -beta, -alpha);
      if (value > score) { move = bit; score = value; }
      if (score >= beta || !child.own) break;
      alpha = Math.max(alpha, score);
    }
    const bound = score <= start ? -1 : score >= beta ? 1 : 0;
    table[slot] = { own: s.own, lo: s.lo, hi: s.hi, depth, score, bound, move };
    return score;
  }

  for (let depth = 1; ; depth++) {
    const value = search(root, depth, -Infinity, Infinity) * (humanToMove ? 1 : -1);
    if (Math.abs(value) >= mate) {
      const plies = depth - (Math.abs(value) - mate);
      yield { depth, mate: Math.sign(value) * Math.ceil(plies / 2) };
      return;
    }
    yield { depth, estimate: value };
  }
}
