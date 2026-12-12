// Iterative deepening for the evaluation bar and prepared AI replies.
// A score at the horizon is always an estimate.
import { count, pack, publishPlan, step } from './exact.mjs';
import { lookup } from './first.mjs';
import { key, legal, play, winner } from './game.mjs';
import { packedKey } from './analysis-cache.mjs';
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
const interrupted = Symbol('reply budget exceeded');

// Use a full window for the AI position, even when the human search
// pruned this move. Never publish a partially searched reply.
export function analyzeReply(state, depth, tables, limit = 65536, remember) {
  try {
    return analyze(state, true, undefined, undefined, { after: depth - 1, tables, limit, remember, reply: true }).next().value;
  } catch (error) {
    if (error !== interrupted) throw error;
  }
}

export function* analyze(state, second, proof, book, options = {}) {
  const { after = 0, remember, tables = {} } = options;
  if (winner(state)) return;
  const humanToMove = state.ply % 2 === Number(second);
  if (state.ply >= 2 && proof) {
    // A caller with only the winning side can still search for exact mate.
    const known = typeof proof === 'number' ? { score: proof } : proof;
    yield* mateDistance(state, known, humanToMove, book, after, remember, tables, options.onPlan);
    return;
  }
  const root = state.ply < 2 ? state : pack(state);
  let rootMove;
  // Keep memory bounded even when the same board is left open for hours.
  // Verify all 75 bits before using a hit. Only equal horizons share scores.
  const table = tables.scores ??= new Array(1 << 17);
  let horizon, remainingNodes = options.limit;

  // Publish the next turn's results together with the root. A cutoff can
  // certify a win only in the direction it proves. It cannot give an exact
  // distance or establish how far the entire position has been searched.
  function saveLine(s, { depth, score, bound, move: bit }) {
    // Include solved positions further down the line, even if a later
    // hash collision evicts them from the working table.
    // A completed tactical reply needs the winning attacks below depth
    // two as well, even where a cutoff only proved an upper bound.
    if (options.reply) {
      if (score < mate || bound < 0 || (horizon - depth) % 2) return;
    } else if (horizon - depth > 2 && (bound || depth < 3 || Math.abs(score) < mate)) return;
    const move = 31 - Math.clz32(bit);
    const human = (horizon - depth) % 2 ? !humanToMove : humanToMove;
    const value = human ? score : -score;
    if (Math.abs(score) >= mate) {
      if (bound && bound !== Math.sign(score)) return;
      const turns = Math.sign(value) * Math.ceil((depth - (Math.abs(score) - mate)) / 2);
      remember(packedKey(s, human), bound ? { bound: turns, move } : { depth, mate: turns, move });
    } else if (!bound) {
      remember(packedKey(s, human), { depth, estimate: value, move });
    }
  }

  function search(s, depth, alpha, beta) {
    if (remainingNodes != null && --remainingNodes < 0) throw interrupted;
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
          (entry.bound === -1 && entry.score <= alpha))) {
        if (remember) saveLine(s, entry);
        return entry.score;
      }
    }

    // An interleaved reply search can evict the root from the table.
    // Keep its last choice first so tied moves don't displace the hint.
    if (s === root && rootMove != null) preferred = 1 << rootMove;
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
    else if (remember) saveLine(s, table[slot]);
    return score;
  }

  for (let depth = after + 1; ; depth++) {
    horizon = depth;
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
function* mateDistance(state, proof, humanToMove, book, after, remember, tables, onPlan) {
  const root = pack(state);
  // A winning choice proves the current ceiling. A losing player keeps
  // the last defense that ruled out a shorter win, even once all moves lose.
  let move = proof.move ?? (proof.score === -1 ? legal(state)[0] : undefined);
  let remaining = Infinity;
  const size = 1 << 19;
  const owners = tables.owners ??= new Uint32Array(size);
  const lows = tables.lows ??= new Uint32Array(size);
  const highs = tables.highs ??= new Uint32Array(size);
  const bounds = tables.bounds ??= new Int32Array(size);
  const choicesByBoard = tables.moves ??= new Uint8Array(size);
  const stack = [];

  // Order moves by territory and charge. This never decides an outcome.
  function strength(cells, lo, hi) {
    return 9 * count(cells) + 3 * count(cells & hi) + 5 * count(cells & lo & hi);
  }

  const sign = humanToMove ? proof.score : -proof.score;
  // A new, shorter attack can leave the old strategy entirely. Preserve
  // its defenses too. Keep the ordinary evaluator's memory budget unchanged.
  const plans = sign < 0 && onPlan && (tables.plans ??= new Array(size));
  const published = plans && new WeakSet();
  let lastPlan;
  function saveAttack(s, depth, square, distance) {
    if (plans && distance <= 1) publishPlan(lastPlan, onPlan, published);
    remember(packedKey(s, sign > 0), { bound: sign * Math.ceil(depth / 2), move: square });
  }

  function canFinish(s, depth, distance = 0) {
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
        if (bound > 0 && depth >= bound && (!plans || plans[slot])) {
          if (plans) lastPlan = plans[slot];
          if (remember && attacking && distance <= 2) saveAttack(s, bound, choicesByBoard[slot], distance);
          return true;
        }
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
        if (plans && attacking) lastPlan = { s, move: square, rank: 1 };
        if (s === root) move = square;
        else if (remember && attacking && distance <= 2) saveAttack(s, 1, square, distance);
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
    let replies;
    for (let i = 0; i < n; i++) {
      const result = canFinish(children[i], depth - 1, distance + 1);
      // An interrupted probe proves nothing about this node. Never cache it.
      if (result === undefined) return;
      if (plans && !attacking && result) (replies ??= []).push(lastPlan);
      if (result === attacking) {
        if (s === root) move = choices[i];
        if (attacking) {
          choicesByBoard[slot] = choices[i];
          if (plans) lastPlan = { s, move: choices[i], rank: depth, replies: lastPlan };
          if (remember && s !== root && distance <= 2) saveAttack(s, depth, choices[i], distance);
        }
        won = attacking;
        break;
      }
    }
    owners[slot] = own;
    lows[slot] = lo;
    highs[slot] = hi;
    bounds[slot] = won ? depth : -depth;
    if (tables.plans) {
      if (plans && won && !attacking) lastPlan = replies;
      tables.plans[slot] = plans && won ? lastPlan : undefined;
    }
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

  let rank = proof.rank;
  // Each completed depth excludes faster wins of the matching parity.
  // A guaranteed distance by itself never counts as a completed depth.
  const first = proof.score === 1 ? 1 : 2;
  let start = after + 1;
  if (start % 2 !== first % 2) start++;
  for (let depth = start; ; depth += 2) {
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
