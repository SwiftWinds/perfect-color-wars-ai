// Iterative deepening for the optional evaluation bar runs independently
// of move selection. A score at the horizon is always an estimate.
import { count, pack, step } from './exact.mjs';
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
export function* analyze(state, second, provenScore = 0) {
  if (winner(state)) return;
  const humanToMove = state.ply % 2 === Number(second);
  const root = state.ply < 2 ? state : pack(state);
  if (state.ply >= 2 && provenScore) {
    yield* mateDistance(root, provenScore, humanToMove);
    return;
  }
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

// When the winner is already proved, we only need to ask whether that
// player can finish within a given depth. Check the earliest possible
// finish first, then extend by one move for each side. Book ranks can
// be loose upper bounds, so only a terminal win counts as a finish.
function* mateDistance(root, provenScore, humanToMove) {
  const size = 1 << 19;
  const owners = new Uint32Array(size), lows = new Uint32Array(size), highs = new Uint32Array(size);
  const bounds = new Int32Array(size);
  const stack = [];

  // Order moves by territory and charge. This never decides an outcome.
  function strength(cells, lo, hi) {
    return 9 * count(cells) + 3 * count(cells & hi) + 5 * count(cells & lo & hi);
  }

  function canFinish(s, depth) {
    const { own, lo, hi } = s;
    const slot = (Math.imul(own, 0x9e3779b1) ^ Math.imul(lo, 0x85ebca6b) ^
      Math.imul(hi, 0xc2b2ae35)) >>> 13;
    const attacking = depth % 2 === 1;
    if (owners[slot] === own && lows[slot] === lo && highs[slot] === hi) {
      // A win at d works at d+2, and a defense at d works at d-2.
      // Opposite parity would ask about the other player on this board.
      const bound = bounds[slot];
      if ((bound & 1) === (depth & 1)) {
        if (bound > 0 && depth >= bound) return true;
        if (bound < 0 && depth <= -bound) return false;
      }
    }

    const { children, scores } = stack[depth] ??= { children: [], scores: new Int32Array(25) };
    let n = 0;
    // On the last move only a burst can eliminate the opponent.
    for (let moves = depth === 1 ? own & lo & hi : own; moves; moves &= moves - 1) {
      const next = step(s, 31 - Math.clz32(moves & -moves));
      if (!next.own) return attacking;
      if (depth === 1) continue;
      const score = strength((next.hi | next.lo) ^ next.own, next.lo, next.hi)
        - strength(next.own, next.lo, next.hi);
      let i = n++;
      while (i && score > scores[i - 1]) {
        children[i] = children[i - 1];
        scores[i] = scores[i - 1];
        i--;
      }
      children[i] = next;
      scores[i] = score;
    }
    // One winning attack suffices. The defender gets every legal reply.
    let won = !attacking;
    for (let i = 0; i < n; i++) {
      if (canFinish(children[i], depth - 1) === attacking) {
        won = attacking;
        break;
      }
    }
    owners[slot] = own;
    lows[slot] = lo;
    highs[slot] = hi;
    bounds[slot] = won ? depth : -depth;
    return won;
  }

  const sign = humanToMove ? provenScore : -provenScore;
  for (let depth = provenScore === 1 ? 1 : 2; ; depth += 2) {
    if (canFinish(root, depth)) {
      yield { depth, mate: sign * Math.ceil(depth / 2) };
      return;
    }
    yield { depth };
  }
}
