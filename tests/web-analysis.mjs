import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openingBounds } from '../scripts/check-opening.mjs';
import { analyze } from '../web/analysis.mjs';
import { evaluatePosition, positionProof } from '../web/evaluation.mjs';
import { decode, initial, key, legal, play, winner } from '../web/game.mjs';

const replay = moves => moves.reduce((s, m) => play(s, m).state, initial());
// Two real, reachable Play second positions. The shorter game has a longer mate.
const two = replay([12,16,12,16,7,11,7,17,7,11,2,6,2,12,8,6,8,7,13,10,2,12,1,7,1,7,0,7,0,11,0]);
const five = replay([12,16,12,16,7,11,7,17,7,11,2,6,2,12,8,6,8,7,13,11,2,12,1]);
assert.deepEqual(two.board, [0,2,-3,-2,0, 3,0,-2,-2,-1, -3,-1,-1,-1,-1, -1,-3,-1,-2,0, 0,-1,-1,0,0]);
assert.deepEqual(five.board, [0,3,-1,-2,0, -1,-1,-1,-1,-1, -1,-3,-3,0,-1, -1,-2,0,-2,0, 0,-1,-1,0,0]);

// Independently verify the shortest distance with the ordinary game rules.
// The player to move needs one winning move against every legal defense.
function winningMoves(state, turns) {
  if (turns < 1) return [];
  const attacker = state.ply % 2 ? -1 : 1;
  const cache = new Map();
  function wins(s, left) {
    if (winner(s)) return winner(s) === attacker;
    if (!left) return false;
    const id = left + '/' + key(s);
    if (!cache.has(id)) {
      const next = move => wins(play(s, move).state, left - 1);
      cache.set(id, s.ply % 2 === state.ply % 2 ? legal(s).some(next) : legal(s).every(next));
    }
    return cache.get(id);
  }
  return legal(state).filter(move => wins(play(state, move).state, 2 * turns - 2));
}

for (const [state, moves, starts] of [[two, 2, [10]], [five, 5, [3, 5, 6]]]) {
  assert.deepEqual(winningMoves(state, moves - 1), []);
  assert.deepEqual(winningMoves(state, moves), starts);
  const search = analyze(state, true);
  for (let d = 1; d < 2 * moves - 1; d++) {
    const result = search.next().value;
    assert.equal(result.depth, d);
    assert(legal(state).includes(result.move));
    assert(Math.abs(result.estimate) <= 1);
    assert.match(evaluatePosition(state, null, true, result).label, /^[+−]?\d\.\d$/);
  }
  const proof = search.next().value;
  assert.equal(proof.depth, moves * 2 - 1);
  assert.equal(proof.mate, moves);
  assert(starts.includes(proof.move));
  assert.deepEqual(evaluatePosition(state, null, true, proof), { label: 'M' + moves, percent: 100 });
  assert(search.next().done);
}

const reply = play(two, 10).state;
assert.deepEqual(legal(reply), [1]);
assert.deepEqual([...analyze(reply, true)].at(-1), { depth: 2, mate: 1, move: 1 });
const loss = [...analyze(reply, false)].at(-1);
assert.deepEqual(loss, { depth: 2, mate: -1, move: 1 });
assert.deepEqual(evaluatePosition(reply, null, false, loss), { label: '−M1', percent: 0 });
const finish = play(reply, 1).state;
assert.deepEqual(analyze(finish, true).next().value, { depth: 1, mate: 1, move: 2 });
assert.equal(winner(play(finish, 2).state), -1);

// Square zero is a real move, including on the first placement.
assert.equal(analyze(initial(), false).next().value.move, 0);
const corner = replay([0, 1]);
for (const proof of [undefined, 1, { score: 1, move: 0, rank: 1 }]) {
  assert.deepEqual(analyze(corner, false, proof).next().value, { depth: 1, mate: 1, move: 0 });
}

// A board with no short proof keeps deepening instead of treating a cutoff
// as a draw or interpreting a strategy-book upper bound as an exact mate.
for (const state of [initial(), replay([12]), replay([12,2,12,2])]) {
  const ongoing = analyze(state, true);
  for (let depth = 1; depth <= 12; depth++) {
    const step = ongoing.next().value;
    assert.equal(step.depth, depth);
    assert(Number.isFinite(step.estimate));
    assert(legal(state).includes(step.move));
  }
}
console.log('Verified exact M2 and M5, optimal defenses, signed scores and deepening search');

const book = JSON.parse(fs.readFileSync(new URL('../proofs/book.json', import.meta.url)));

// A local probe proves a faster win than the original book move. The
// early exact result must recommend an attack that achieves that distance.
const attack = decode('119738e48ecb5b91b6db');
const [attackScore, attackMove, attackRank] = book.entries[key(attack)];
const improved = [...analyze(attack, false, { score: attackScore, move: attackMove, rank: attackRank }, book)];
const quickest = winningMoves(attack, 6);
assert(!quickest.includes(attackMove));
assert.equal(improved[0].move, attackMove);
assert.equal(improved.at(-1).depth, 9);
assert.equal(improved.at(-1).mate, 6);
assert(quickest.includes(improved.at(-1).move));

// Only square 5 averts immediate defeat. The next completed horizon
// proves the loss and must keep that defense instead of the first tile.
const defense = decode('1661b81a6994da4db6db');
assert.deepEqual(legal(defense), [0, 5]);
assert(winningMoves(play(defense, 0).state, 1).length);
assert.deepEqual(winningMoves(play(defense, 5).state, 1), []);
assert.deepEqual([...analyze(defense, false, -1)], [
  { depth: 2, move: 5 }, { depth: 4, mate: -2, move: 5 }
]);
assert.deepEqual(analyze(defense, false, { score: -1, rank: 4 }).next().value,
  { depth: 2, mate: -2, move: 5 });

// The Play first screenshot has a 17-move guarantee after checking
// symmetries. Search shortens it to 11 and rules out anything faster.
const turnSix = replay([12,16,12,16,7,11,7,17,13,17]);
assert.deepEqual(turnSix.board, [0,0,0,0,0, 0,0,3,0,0, 0,-3,-1,2,0, -1,-1,0,-1,0, 0,-1,-1,0,0]);
const proof = positionProof(turnSix, book);
assert.equal(proof.rank, 34);
const distance = [...analyze(turnSix, false, proof, book)];
const labels = distance.map(step => evaluatePosition(turnSix, book, false, step).label);
assert.deepEqual([...new Set(labels)], ['−M17', '−M15', '−M14', '−M11']);
assert(distance.every(step => legal(turnSix).includes(step.move)));
const delay = distance.at(-1).move;
assert.deepEqual(distance.at(-1), { depth: 20, mate: -11, move: delay });
const scoreOnly = [...analyze(turnSix, false, proof.score)];
assert.deepEqual(scoreOnly.at(-2), { depth: 20, move: delay });
assert.deepEqual(scoreOnly.at(-1), { depth: 22, mate: -11, move: delay });

// Reproduce the Play second screenshot. Without extra downloads the
// worker tightens the initial guarantee several times during the search.
const fourteen = replay([12,6,12,6,13,7,13,11,13,7,14]);
const first = positionProof(fourteen, book);
assert.equal(first.rank, 53);
const search = analyze(fourteen, true, first, book);
let last = 27, improvements = 0;
for (let depth = 1; depth <= 13; depth += 2) {
  const step = search.next().value;
  assert.equal(step.depth, depth);
  assert(legal(fourteen).includes(step.move));
  assert(!step.mate && step.bound <= last && step.bound >= 14);
  if (step.bound < last) improvements++;
  last = step.bound;
}
assert(improvements >= 2);
const indexed = { ...book, bounds: openingBounds() };
assert.deepEqual(positionProof(fourteen, indexed), { score: 1, move: 8, rank: 27 });
assert.deepEqual(evaluatePosition(fourteen, indexed, true), { percent: 100, label: 'M14' });
assert.deepEqual(evaluatePosition(fourteen, indexed, false), { percent: 0, label: '−M14' });

// Compare the specialized search with full-window analysis across both
// seats, each winner, and both sides to move. Stop at the certified bound.
function result(search, rank) {
  for (const step of search) {
    if (step.mate) return step;
    assert(step.depth < rank);
  }
  assert.fail('Missing mate');
}
for (let rank = 1; rank <= 8; rank++) {
  const cases = Object.entries(book.entries).filter(([id, e]) => id.length === 20 && e[2] === rank);
  for (let i = 0; i < 4; i++) {
    const [id, [score, move]] = cases[Math.floor(cases.length * i / 4)];
    const s = decode(id);
    if (i % 2) {
      s.ply = 3;
      s.board = s.board.map(v => -v);
    }
    const fast = result(analyze(s, i >= 2, { score, move, rank }, book), rank);
    const full = result(analyze(s, i >= 2), rank);
    assert.equal(fast.mate, full.mate);
    assert(fast.depth === full.depth || fast.depth === full.depth - 2);
    const turns = Math.abs(full.mate);
    for (const choice of [fast.move, full.move]) {
      assert(legal(s).includes(choice));
      if (score === 1) assert(winningMoves(s, turns).includes(choice));
      else assert.deepEqual(winningMoves(play(s, choice).state, turns - 1), []);
    }
  }
}
console.log('Verified −M11 and shortest-win search against full analysis');
