// Offline lower bound. The fast tests separately replay the matching winning
// certificates. Here we ask if player two can finish one turn earlier.
// Use the same exact transitions as the live analyzer, with a larger cache
// and remembered refutations for the much deeper opening searches.
import assert from 'node:assert/strict';
import { count, pack, step } from '../web/exact.mjs';
import { initial, legal, play } from '../web/game.mjs';
import { maps } from '../web/first.mjs';
import { openingMate } from '../web/evaluation.mjs';

const bits = 25;
const cache = new Uint32Array(4 * (1 << bits));
const stack = [];
const inside = 0b00000_01110_01110_01110_00000;

// Only move ordering uses a heuristic. Every answer comes from elimination,
// exhaustion of the horizon or a previously checked bound on this board.
function strength(tiles, lo, hi) {
  return 8 * count(tiles) + 3 * count(tiles & inside) + 4 * count(tiles & hi) + 3 * count(tiles & hi & lo);
}
function neighbors(cells) {
  const left = 0x1ffffff / 31, right = left << 4;
  return ((cells & ~right) << 1 | (cells & ~left) >>> 1 | cells >>> 5 | cells << 5) & 0x1ffffff;
}
function priority({ own, lo, hi }) {
  const other = (lo | hi) ^ own, hot = lo & hi;
  const danger = neighbors(own & hot) & other;
  return strength(other, lo, hi) - strength(own, lo, hi) - 8 * count(danger) - 6 * count(danger & hot)
    + 3 * count(neighbors(other & hot) & own & ~hot);
}

function canFinish(state, depth) {
  const { own, lo, hi } = state;
  // Player two has the final turn. Only a burst can take the last tile.
  if (depth === 1) {
    for (let m = own & lo & hi; m; m &= m - 1) {
      if (!step(state, 31 - Math.clz32(m & -m)).own) return true;
    }
    return false;
  }
  const attacking = depth % 2 === 1;
  const slot = ((Math.imul(own, 0x9e3779b1) ^ Math.imul(lo, 0x85ebca6b) ^
    Math.imul(hi, 0xc2b2ae35)) >>> (32 - bits)) * 4;
  let preferred = 0;
  // Check every board bit. Equal parity means the same side has the move.
  // Success at d implies success at d+2, failure at d implies failure at d-2.
  if (cache[slot] === own && cache[slot + 1] === lo && cache[slot + 2] === hi) {
    const stored = cache[slot + 3], bound = stored >> 25;
    if ((bound & 1) === (depth & 1)) {
      if (bound > 0 && bound <= depth) return true;
      if (bound < 0 && -bound >= depth) return false;
      preferred = stored & 0x1ffffff;
    }
  }

  // Player two needs one winning attack. One defense suffices for player one.
  let choice = 0;
  if (preferred) {
    const next = step(state, 31 - Math.clz32(preferred));
    if (!next.own || canFinish(next, depth - 1) === attacking) choice = preferred;
  }
  if (!choice) {
    const { children, scores, moves } = stack[depth] ??= {
      children: [], scores: new Int32Array(25), moves: new Int32Array(25)
    };
    let n = 0;
    for (let m = own ^ preferred; m; m &= m - 1) {
      const bit = m & -m, next = step(state, 31 - Math.clz32(bit));
      if (!next.own) { choice = bit; break; }
      const score = priority(next);
      let i = n++;
      while (i && score > scores[i - 1]) {
        children[i] = children[i - 1];
        scores[i] = scores[i - 1];
        moves[i] = moves[i - 1];
        i--;
      }
      children[i] = next;
      scores[i] = score;
      moves[i] = bit;
    }
    for (let i = 0; !choice && i < n; i++) {
      if (canFinish(children[i], depth - 1) === attacking) choice = moves[i];
    }
  }
  const won = choice ? attacking : !attacking;
  cache[slot] = own;
  cache[slot + 1] = lo;
  cache[slot + 2] = hi;
  // Signed 7-bit horizon followed by the 25-bit move mask.
  cache[slot + 3] = ((won ? depth : -depth) << 25) | choice;
  return won;
}

function ruleOut(state, turns, description) {
  const start = performance.now();
  const root = pack(state);
  assert(turns > 0 && turns * 2 < 64);
  for (let depth = 2; depth <= turns * 2; depth += 2) {
    assert(!canFinish(root, depth), description + ' can finish at depth ' + depth);
  }
  console.log(description, 'cannot finish in', turns, 'more turns;', Math.round(performance.now() - start), 'ms');
}

// Verify every possible starting square up to rotations and reflections.
// The winning certificates establish the upper bounds. To show the
// fastest win is no earlier, consider every reply by player two.
const seeds = [0, 1, 2, 6, 7, 12];
const firstMoves = process.argv.slice(2).map(Number);
for (const first of firstMoves.length ? firstMoves : seeds) {
  assert(seeds.includes(first));
  const s = play(initial(), first).state;
  const turns = openingMate(s, true);
  assert(turns >= 2);
  // Neither side can win on placement. No earlier win exists for M2.
  if (turns === 2) continue;
  const equivalent = maps.filter(map => map[first] === first);
  // After center, all but the edge middles and diagonals already lose
  // to player one. web-proof.mjs replays every defense to those wins.
  const replies = first === 12 ? [2, 16] :
    legal(s).filter(reply => !equivalent.some(map => map[reply] < reply));
  for (const reply of replies) {
    const state = play(s, reply).state;
    ruleOut(state, turns - 2, 'Placements ' + first + ', ' + reply);
  }
}
