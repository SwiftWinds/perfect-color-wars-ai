import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aiMove, initial, key, legal, play, winner } from '../web/game.mjs';
import { maps } from '../web/first.mjs';
import { evaluatePosition, openingMate } from '../web/evaluation.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL('../proofs/' + name, import.meta.url)));
const certificates = read('opening-mate.json');
const book = read('book.json');
const after = (s, move) => play(s, move).state;
const transform = (s, map) => ({ ply: s.ply, board: map.map(i => s.board[i]) });

// Upper bound. Each letter selects one legal player-two move on first
// visit. Replay every player-one defense in row-major order, independent
// of move ordering, cache contents and heuristics in the search engine.
function verify(root, choices) {
  const ranks = new Map();
  let cursor = 0;
  function visit(s) {
    if (winner(s)) {
      assert.equal(winner(s), -1);
      return 0;
    }
    const id = key(s);
    if (ranks.has(id)) {
      const rank = ranks.get(id);
      assert(rank && rank % 2 === s.ply % 2, 'Cycle or inconsistent proof');
      return rank;
    }
    ranks.set(id, 0);
    const moves = s.ply % 2 ? [choices.charCodeAt(cursor++) - 97] : legal(s);
    const rank = 1 + Math.max(...moves.map(m => visit(after(s, m))));
    ranks.set(id, rank);
    return rank;
  }
  const distance = visit(root);
  assert.equal(cursor, choices.length);
  return { ranks, distance };
}

function check(s, turns) {
  assert.equal(openingMate(s, true), turns);
  assert.equal(openingMate(s, false), -turns);
  assert.deepEqual(evaluatePosition(s, book, true), { percent: 100, label: 'M' + turns });
  assert.deepEqual(evaluatePosition(s, book, false), { percent: 0, label: '−M' + turns });
}

const covered = new Set();
let longest = 0, positions = 0;
for (const [pair, choices] of Object.entries(certificates)) {
  const [first, reply] = Array.from(pair, c => c.charCodeAt(0) - 97);
  let state = after(after(initial(), first), reply);
  const { ranks, distance } = verify(state, choices);
  positions += ranks.size;
  longest = Math.max(longest, 1 + distance / 2);
  for (const map of maps) {
    covered.add(map[first]);
    check(after(initial(), map[first]), 1 + distance / 2);
  }

  // The offline lower search rules out a faster win after this pair.
  // Along the line, a winning move achieving that bound preserves equality.
  // A defense also preserves it if every other defense is shorter or
  // equivalent by symmetry. Never infer shortest distance from rank alone.
  const continuation = first === 12 ? [7, 11, 7, 17, 7, 11] : [];
  for (const move of [first, reply, ...continuation, null]) {
    if (winner(state)) break;
    const rank = ranks.get(key(state));
    for (const map of maps) {
      check(transform(state, map), Math.ceil(rank / 2));
    }
    if (move === null) break;
    const next = after(state, move);
    assert.equal(winner(next) ? 0 : ranks.get(key(next)), rank - 1);
    if (state.ply % 2 === 0) {
      for (const m of legal(state)) {
        const child = after(state, m);
        if (ranks.get(key(child)) === rank - 1) {
          assert(maps.some(map => key(transform(next, map)) === key(child)));
        }
      }
    }
    state = next;
  }
}
assert.equal(covered.size, 25);
assert.equal(longest, 19);
check(initial(), longest);
const center = after(initial(), 12);
check(center, longest);
for (const first of legal(initial())) {
  const s = after(initial(), first);
  assert(openingMate(after(s, aiMove(s, book)), true) > 0);
}
for (const reply of legal(center)) {
  const mate = openingMate(after(center, reply), true);
  if ([6, 8, 16, 18].includes(reply)) assert.equal(mate, 18);
  else assert.equal(mate, undefined);
}
console.log({ openingMate: longest, openings: covered.size, proofPositions: positions });
