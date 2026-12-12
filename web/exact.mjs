// Exact first-seat solver for verification. Fast proof-number search
// and exhaustive minimax share no heuristic conclusions.
import { key, legal, play, winner } from './game.mjs';
import { distinctMoves, lookup } from './first.mjs';

// Three 25-bit masks encode the owner to move and the two bits of each
// stable count. Empty cells have no owner. Only used after placements.
const all = (1 << 25) - 1, left = all / 31, right = left << 4;
const inside = all & ~(left | right | 31 | (31 << 20));
const index = bits => 31 - Math.clz32(bits & -bits);
function neighbors(bits) {
  return ((bits & ~right) << 1 | (bits & ~left) >>> 1 | bits << 5 | bits >>> 5) & all;
}
export function count(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}
export function pack(state) {
  let own = 0, lo = 0, hi = 0;
  const sign = state.ply % 2 ? -1 : 1;
  for (let i = 0; i < 25; i++) {
    const v = state.board[i];
    if (sign * v > 0) own |= 1 << i;
    if (Math.abs(v) & 1) lo |= 1 << i;
    if (Math.abs(v) & 2) hi |= 1 << i;
  }
  return { own, lo, hi };
}

// Waves have alternating checkerboard parity. All sources in the same
// wave are nonadjacent. An arrival at height h creates max(0,h+hits-3)
// pulses. Keep every duplicate, including arrivals at a queued square.
export function step({ own, lo, hi }, move) {
  let other = (lo | hi) ^ own;
  const bit = 1 << move;
  if (!(bit & lo & hi)) return { own: other, lo: lo ^ bit, hi: hi ^ (lo & bit) };

  let wave = bit, pulses, incoming;
  while (wave) {
    lo &= ~wave;
    hi &= ~wave;
    const targets = neighbors(wave);
    other &= ~targets;
    if (!other) return { own: 0, lo: 0, hi: 0 };
    if (!pulses && !(wave & (wave - 1))) {
      wave = lo & hi & targets;
      hi ^= lo & targets;
      lo ^= targets;
      continue;
    }
    pulses ??= new Float64Array(25).fill(1);
    incoming ??= new Float64Array(25);
    for (let w = wave; w; w &= w - 1) {
      const n = pulses[index(w)];
      for (let t = neighbors(w & -w); t; t &= t - 1) incoming[index(t)] += n;
    }
    wave = 0;
    for (let t = targets; t; t &= t - 1) {
      const i = index(t), b = 1 << i;
      const total = incoming[i] + ((lo >>> i) & 1) + 2 * ((hi >>> i) & 1);
      incoming[i] = 0;
      lo &= ~b;
      hi &= ~b;
      if (total >= 4) {
        // With at least 25 pulses, even losing three to every empty
        // square reaches every tile (maximum Manhattan distance eight).
        if (total - 3 >= 25) return { own: 0, lo: 0, hi: 0 };
        pulses[i] = total - 3;
        wave |= b;
      } else {
        if (total & 1) lo |= b;
        if (total & 2) hi |= b;
      }
    }
  }
  return { own: other, lo, hi };
}

// Unknown leaves always have strictly positive proof and disproof numbers.
// Only elimination, one proved losing child or ALL proved winning children
// can produce a zero. Cache collisions evict estimates, never alias boards.
const infinity = 1e30;
function proofSearch(root, bound, tick, book, remember) {
  const horizon = Math.min(192, bound);
  const rootMoves = distinctMoves(root).reduce((mask, i) => mask | (1 << i), 0);
  // A newly reached line may already have a certificate. Consult the
  // books near the root without doing symmetry lookups on every leaf.
  const checked = new Set();
  function probe({ own, lo, hi }, distance) {
    const id = (BigInt(own) << 50n) | (BigInt(lo) << 25n) | BigInt(hi);
    if (checked.has(id)) return;
    checked.add(id);
    const sign = distance % 2 ? -1 : 1;
    const board = Array.from({ length: 25 }, (_, i) => {
      const value = ((lo >>> i) & 1) + 2 * ((hi >>> i) & 1);
      return value * ((own & (1 << i)) ? sign : -sign);
    });
    return lookup({ board, ply: root.ply + distance }, book);
  }
  const size = 1 << 20;
  const owners = new Uint32Array(size), lows = new Uint32Array(size), highs = new Uint32Array(size);
  const proof = new Float64Array(size), disproof = new Float64Array(size), ranks = new Uint16Array(size);
  // Keep the proof alongside its score. A win keeps one attack, a loss
  // keeps every reply. References stay valid if a table slot is reused.
  const plans = remember && new Array(size);
  const slot = s => (Math.imul(s.own, 0x9e3779b1) ^ Math.imul(s.lo, 0x85ebca6b) ^
    Math.imul(s.hi, 0xc2b2ae35)) >>> 12;
  const strength = (cells, lo, hi) => 6 + 8 * count(cells) + count(cells & inside) +
    3 * count(cells & hi) + 5 * count(cells & lo & hi);
  function child(s, move, depth) {
    const { own, lo, hi } = s;
    if (!own) return { s, move, p: infinity, d: 0, rank: 0 };
    if (!depth) return { s, move, p: infinity, d: infinity, rank: 0 };
    const i = slot(s);
    if (owners[i] === own && lows[i] === lo && highs[i] === hi && ranks[i] <= depth) {
      return { s, move, p: proof[i], d: disproof[i], rank: ranks[i], plan: plans?.[i] };
    }
    for (let q = own & lo & hi; q; q &= q - 1) {
      if (!step(s, index(q)).own) return {
        s, move, p: 0, d: infinity, rank: 1,
        plan: plans && { s, move: index(q), rank: 1 }
      };
    }
    const ratio = strength(own, lo, hi) / strength((lo | hi) ^ own, lo, hi);
    const weight = ratio * ratio * ratio;
    return { s, move, p: Math.max(1, Math.min(2048, 64 / weight)),
      d: Math.max(1, Math.min(2048, 64 * weight)), rank: 0 };
  }
  let remaining, answer;
  function visit(node, depth, tp, td) {
    if (!depth) {
      node.p = node.d = infinity;
      return;
    }
    if (--remaining < 0) return;
    if ((remaining & 4095) === 0) tick();
    const s = node.s, children = [];
    if (book && node !== rootNode && depth >= horizon - 8 && checked.size < 10000) {
      const entry = probe(s, horizon - depth);
      if (entry && entry.rank <= depth) {
        node.p = entry.score === 1 ? 0 : infinity;
        node.d = entry.score === -1 ? 0 : infinity;
        node.rank = entry.rank;
        // The rest of an indexed strategy is already in the book.
        if (plans && entry.score === 1) node.plan = { s, move: entry.move, rank: entry.rank };
        save(node);
        return;
      }
    }
    for (let q = node === rootNode ? rootMoves : s.own; q; q &= q - 1) {
      const move = index(q);
      const option = child(step(s, move), move, depth - 1);
      children.push(option);
      if (option.d === 0) break;
    }
    for (;;) {
      let best, second = infinity, sum = 0, longest = 0, candidates = 0;
      for (const c of children) {
        if (!best || c.d < best.d) {
          if (best) second = best.d;
          best = c;
        } else second = Math.min(second, c.d);
        if (c.p !== 0) candidates++;
        sum += c.p;
        longest = Math.max(longest, c.rank);
      }
      node.p = best.d;
      node.d = Math.min(infinity, sum);
      node.rank = !node.p ? best.rank + 1 : !node.d ? longest + 1 : 0;
      if (plans && !node.p) {
        node.plan = { s, move: best.move, rank: node.rank, replies: best.plan };
      } else if (plans && !node.d) {
        node.plan = children.map(c => c.plan);
      }
      if (node === rootNode) {
        if (!node.p && node.rank <= bound) answer = { move: best.move, rank: node.rank };
        else if (candidates <= 1) {
          const only = children.find(c => c.p !== 0);
          answer = { move: (only ?? best).move, rank: 0 };
        }
        if (answer) return;
      }
      if (!node.p || !node.d || node.p >= tp || node.d >= td || remaining <= 0) break;
      const nextP = td === infinity ? infinity : td - sum + best.p;
      const nextD = Math.min(tp, second * 1.3 + 1);
      visit(best, depth - 1, nextP, nextD);
    }
    if (remaining > 0) save(node);
  }
  function save(node) {
    const s = node.s;
    const i = slot(s);
    owners[i] = s.own; lows[i] = s.lo; highs[i] = s.hi;
    if (plans) plans[i] = node.plan;
    proof[i] = node.p; disproof[i] = node.d; ranks[i] = node.rank;
  }
  const rootNode = { s: pack(root) };
  return budget => {
    remaining = budget;
    visit(rootNode, horizon, infinity, infinity);
    if (answer?.rank && remember) publishPlan(rootNode.plan, remember);
    return answer;
  };
}

// Publish just the selected strategy, including every defense. Shared
// subtrees stay shared even after their table slots have been evicted.
export function publishPlan(root, remember, seen = new Set()) {
  const pending = [root];
  while (pending.length) {
    const plan = pending.pop();
    if (seen.has(plan)) continue;
    seen.add(plan);
    remember(plan.s, plan.move, plan.rank);
    if (plan.replies) pending.push(...plan.replies);
  }
}

// Complete backstop. The game is finite-state. Infinite play is a draw.
// A forced winner can decrease its attractor rank on every ply, so never
// needs a repeated position. A repetition on the current path is therefore
// a draw leaf when computing the root value. Never memoize these leaves or
// their ancestors globally. An explicit stack avoids JS recursion limits.
export function* exhaustive(root, rules = { legal, play, key, winner }, remember) {
  const path = new Set();
  function frame(state) {
    const id = rules.key(state);
    path.add(id);
    return { state, id, moves: rules.legal(state), next: 0, score: -2, rank: 0 };
  }
  const stack = [frame(root)];
  let horizon = 8, truncated = false;
  function update(parent, score, rank, childPlan) {
    // A loss needs all children. A draw or better makes those unnecessary.
    if (remember && score === -1 && parent.score < 0) (parent.losses ??= []).push(childPlan);
    if (score > parent.score || (score === 1 && rank < parent.rank) ||
        (score === -1 && parent.score === -1 && rank > parent.rank)) {
      parent.score = score;
      parent.rank = rank;
      parent.move = parent.moves[parent.next - 1];
      if (remember && score === 1) {
        parent.plan = { s: pack(parent.state), move: parent.move, rank, replies: childPlan };
      }
    }
  }
  for (;;) {
    const f = stack.at(-1);
    if (f.next < f.moves.length && !(f.score === 1 && f.rank === 1)) {
      const child = rules.play(f.state, f.moves[f.next++]).state;
      if (rules.winner(child)) update(f, 1, 1);
      else if (path.has(rules.key(child))) update(f, 0, 0);
      else if (stack.length >= horizon) {
        // Never interpret an unfinished pass as a draw. Iterative
        // deepening keeps the path small on very long games.
        truncated = true;
      } else stack.push(frame(child));
      yield;
    } else {
      stack.pop();
      path.delete(f.id);
      if (!stack.length) {
        if (!truncated) {
          if (remember && f.score === 1) publishPlan(f.plan, remember);
          return { move: f.move, rank: f.score === 1 ? f.rank : 0 };
        }
        horizon *= 2;
        truncated = false;
        stack.push(frame(root));
      } else if (f.score !== -2) {
        update(stack.at(-1), -f.score, f.rank + 1, f.score === 1 ? f.plan : f.losses);
      }
    }
  }
}

// Keep exhaustive work advancing even when estimates cycle or the cache
// fills up. Neither the batch size nor a search horizon decides a move.
export function exactMove(state, bound = Infinity, progress = () => {}, book, remember) {
  if (state.ply < 2 || state.ply % 2 || winner(state)) throw new Error('Expected a first-player turn');
  let visits = 0, paths = 0;
  const prove = proofSearch(state, bound, () => {
    visits += 4096;
    if (!(visits % 262144)) progress(visits + paths);
  }, book, remember);
  const full = exhaustive(state, undefined, remember);
  for (let batch = 65536; ; batch = Math.min(2 ** 30, batch * 2)) {
    const answer = prove(batch);
    if (answer) return answer;
    for (let i = 0; i < batch / 128; i++) {
      const result = full.next();
      if (result.done) return result.value;
      if (!(++paths % 262144)) progress(visits + paths);
    }
  }
}
