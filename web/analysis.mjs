// Iterative deepening for the optional evaluation bar runs independently
// of move selection. A score at the horizon is always an estimate.
import { count, pack, step } from './exact.mjs';
import { lookup } from './first.mjs';
import { key, legal, play, winner } from './game.mjs';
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
export function* analyze(state, second, proof, book) {
  if (winner(state)) return;
  const humanToMove = state.ply % 2 === Number(second);
  if (state.ply >= 2 && proof) {
    // A caller with only the winning side can still search for exact mate.
    const known = typeof proof === 'number' ? { score: proof } : proof;
    yield* mateDistance(state, known, humanToMove, book);
    return;
  }
  const root = state.ply < 2 ? state : pack(state);
  let rootMove;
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
        const score = -search(next, depth - 1, -beta, -alpha);
        if (score > alpha) {
          alpha = score;
          if (s === root) rootMove = move;
        }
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
      if (s !== root && entry.depth === depth && (!entry.bound ||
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
    if (s === root) rootMove = 31 - Math.clz32(move);
    return score;
  }

  for (let depth = 1; ; depth++) {
    const value = search(root, depth, -Infinity, Infinity) * (humanToMove ? 1 : -1);
    if (Math.abs(value) >= mate) {
      const plies = depth - (Math.abs(value) - mate);
      yield { depth, mate: Math.sign(value) * Math.ceil(plies / 2), move: rootMove };
      return;
    }
    yield { depth, estimate: value, move: rootMove };
  }
}

// Follow the certified attack and EVERY defense, children first. A
// compressed certificate can omit continuations. Keep its guarantee at
// those leaves, as well as at the size limit, without guessing any moves.
function strategy(state, proof, book, root) {
  const seen = new Map(), nodes = [];
  function visit(s, rank) {
    const id = key(s);
    if (seen.has(id)) return seen.get(id);
    const node = { position: s === state ? root : pack(s), rank, children: [] };
    seen.set(id, node);
    if (rank > 1 && seen.size < 4096) {
      const attack = rank % 2 === 1;
      const entry = attack && (s === state ? proof : lookup(s, book));
      if (!attack || (entry?.score === 1 && entry.move != null && entry.rank <= rank)) {
        if (attack) node.rank = entry.rank;
        for (const move of attack ? [entry.move] : legal(s)) {
          const child = play(s, move).state;
          if (!winner(child)) node.children.push(visit(child, node.rank - 1));
        }
      }
    }
    nodes.push(node);
    return node;
  }
  visit(state, proof.rank);
  return nodes;
}

// Search from both directions. Rule out shorter wins from the root,
// and try to shorten individual branches of the known winning strategy.
function* mateDistance(state, proof, humanToMove, book) {
  const root = pack(state);
  // A winning choice proves the current ceiling. A losing player keeps
  // the last defense that ruled out a shorter win, even once all moves lose.
  let move = proof.move ?? (proof.score === -1 ? legal(state)[0] : undefined);
  let remaining = Infinity;
  const size = 1 << 19;
  const owners = new Uint32Array(size), lows = new Uint32Array(size), highs = new Uint32Array(size);
  const bounds = new Int32Array(size);
  const stack = [];

  // Order moves by territory and charge. This never decides an outcome.
  function strength(cells, lo, hi) {
    return 9 * count(cells) + 3 * count(cells & hi) + 5 * count(cells & lo & hi);
  }

  function canFinish(s, depth) {
    if (--remaining < 0) return undefined;
    const { own, lo, hi } = s;
    const slot = (Math.imul(own, 0x9e3779b1) ^ Math.imul(lo, 0x85ebca6b) ^
      Math.imul(hi, 0xc2b2ae35)) >>> 13;
    const attacking = depth % 2 === 1;
    // Cache entries store only bounds. At the root we need the move too.
    if (s !== root && owners[slot] === own && lows[slot] === lo && highs[slot] === hi) {
      // A win at d works at d+2, and a defense at d works at d-2.
      // Opposite parity would ask about the other player on this board.
      const bound = bounds[slot];
      if ((bound & 1) === (depth & 1)) {
        if (bound > 0 && depth >= bound) return true;
        if (bound < 0 && depth <= -bound) return false;
      }
    }

    const { children, scores, choices } = stack[depth] ??= {
      children: [], scores: new Int32Array(25), choices: new Uint8Array(25)
    };
    let n = 0;
    // On the last move only a burst can eliminate the opponent.
    for (let moves = depth === 1 ? own & lo & hi : own; moves; moves &= moves - 1) {
      const square = 31 - Math.clz32(moves & -moves);
      const next = step(s, square);
      if (!next.own) {
        if (s === root) move = square;
        return attacking;
      }
      if (depth === 1) continue;
      const score = strength((next.hi | next.lo) ^ next.own, next.lo, next.hi)
        - strength(next.own, next.lo, next.hi);
      let i = n++;
      while (i && score > scores[i - 1]) {
        children[i] = children[i - 1];
        scores[i] = scores[i - 1];
        choices[i] = choices[i - 1];
        i--;
      }
      children[i] = next;
      scores[i] = score;
      choices[i] = square;
    }
    // One winning attack suffices. The defender gets every legal reply.
    let won = !attacking;
    for (let i = 0; i < n; i++) {
      const result = canFinish(children[i], depth - 1);
      // An interrupted probe proves nothing about this node. Never cache it.
      if (result === undefined) return;
      if (result === attacking) {
        if (s === root) move = choices[i];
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

  let nodes;
  function shorten(budget) {
    nodes ??= strategy(state, proof, book, root);
    let total = 1000000;
    for (const node of nodes) {
      // One child for an attack, the slowest possible reply for a defense.
      if (node.children.length) {
        const longest = Math.max(...node.children.map(child => child.rank));
        // An improved child belongs to the original certified attack.
        // A successful local probe below can select a different move.
        if (node.position === root && proof.score === 1 && 1 + longest < node.rank) move = proof.move;
        node.rank = Math.min(node.rank, 1 + longest);
      }
      if (node.rank < 3 || node.rank % 2 === 0 || total <= 0) continue;
      remaining = Math.min(budget, total);
      total -= remaining;
      for (let d = 1; d < node.rank && remaining > 0; d += 2) {
        if (canFinish(node.position, d)) node.rank = d;
      }
      total += Math.max(remaining, 0);
    }
    remaining = Infinity;
    return nodes.at(-1).rank;
  }

  const sign = humanToMove ? proof.score : -proof.score;
  let rank = proof.rank;
  for (let depth = proof.score === 1 ? 1 : 2; ; depth += 2) {
    if ((depth === rank && move != null) || canFinish(root, depth)) {
      yield { depth, mate: sign * Math.ceil(depth / 2), move };
      return;
    }
    if (!rank) {
      yield move == null ? { depth } : { depth, move };
      continue;
    }
    // Between complete depths, spend progressively more on local proofs.
    // Even if every probe runs out of time, the exact search continues.
    const turn = Math.ceil(depth / 2);
    if (book && depth + 2 < rank && turn >= 3 && turn % 2 === 1) {
      rank = shorten(Math.min(32768, 32 * 4 ** (turn - 3)));
    }
    const bound = sign * Math.ceil(rank / 2);
    if (depth + 2 === rank) {
      // The next possible finish is guaranteed and all faster ones failed.
      if (move == null) canFinish(root, rank);
      yield { depth, mate: bound, move };
      return;
    }
    yield { depth, bound, move };
  }
}
