import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lookup } from '../web/first.mjs';
import { analyze } from '../web/analysis.mjs';
import { evaluatePosition } from '../web/evaluation.mjs';
import { decode, initial, key, legal, play, winner } from '../web/game.mjs';

const replay = moves => moves.reduce((s, m) => play(s, m).state, initial());
// Two real, reachable Play second positions. The shorter game has a longer mate.
const two = replay([12,16,12,16,7,11,7,17,7,11,2,6,2,12,8,6,8,7,13,10,2,12,1,7,1,7,0,7,0,11,0]);
const five = replay([12,16,12,16,7,11,7,17,7,11,2,6,2,12,8,6,8,7,13,11,2,12,1]);
assert.deepEqual(two.board, [0,2,-3,-2,0, 3,0,-2,-2,-1, -3,-1,-1,-1,-1, -1,-3,-1,-2,0, 0,-1,-1,0,0]);
assert.deepEqual(five.board, [0,3,-1,-2,0, -1,-1,-1,-1,-1, -1,-3,-3,0,-1, -1,-2,0,-2,0, 0,-1,-1,0,0]);

// Independently verify the shortest distance with the ordinary game rules.
// Blue needs one winning move, red gets to choose any legal defense.
function winningMoves(state, turns) {
  const cache = new Map();
  function wins(s, left) {
    if (winner(s)) return winner(s) === -1;
    if (!left) return false;
    const id = left + '/' + key(s);
    if (!cache.has(id)) {
      const next = move => wins(play(s, move).state, left - 1);
      cache.set(id, s.ply % 2 ? legal(s).some(next) : legal(s).every(next));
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
    assert(Math.abs(result.estimate) <= 1);
    assert.match(evaluatePosition(state, null, true, result).label, /^[+−]?\d\.\d$/);
  }
  const proof = search.next().value;
  assert.deepEqual(proof, { depth: moves * 2 - 1, mate: moves });
  assert.deepEqual(evaluatePosition(state, null, true, proof), { label: 'M' + moves, percent: 100 });
  assert(search.next().done);
}

const reply = play(two, 10).state;
assert.deepEqual(legal(reply), [1]);
assert.deepEqual([...analyze(reply, true)].at(-1), { depth: 2, mate: 1 });
const loss = [...analyze(reply, false)].at(-1);
assert.deepEqual(loss, { depth: 2, mate: -1 });
assert.deepEqual(evaluatePosition(reply, null, false, loss), { label: '−M1', percent: 0 });
const finish = play(reply, 1).state;
assert.deepEqual(analyze(finish, true).next().value, { depth: 1, mate: 1 });
assert.equal(winner(play(finish, 2).state), -1);

// A board with no short proof keeps deepening instead of treating a cutoff
// as a draw or interpreting a strategy-book upper bound as an exact mate.
for (const state of [initial(), replay([12]), replay([12,2,12,2])]) {
  const ongoing = analyze(state, true);
  for (let depth = 1; depth <= 12; depth++) {
    const step = ongoing.next().value;
    assert.equal(step.depth, depth);
    assert(Number.isFinite(step.estimate));
  }
}
console.log('Verified exact M2 and M5, optimal defenses, signed scores and deepening search');

// The Play first screenshot has a book proof of at most 24 AI moves.
// The shortest force is 11 against the best defense, not the book rank.
const book = JSON.parse(fs.readFileSync(new URL('../proofs/book.json', import.meta.url)));
const turnSix = replay([12,16,12,16,7,11,7,17,13,17]);
assert.deepEqual(turnSix.board, [0,0,0,0,0, 0,0,3,0,0, 0,-3,-1,2,0, -1,-1,0,-1,0, 0,-1,-1,0,0]);
const proof = lookup(turnSix, book);
assert.equal(proof.rank, 48);
const distance = analyze(turnSix, false, proof.score);
for (let depth = 2; depth <= 20; depth += 2) {
  const step = distance.next().value;
  assert.deepEqual(step, { depth });
  assert.equal(evaluatePosition(turnSix, book, false, step).label, 'AI can force a win');
}
const mate = distance.next().value;
assert.deepEqual(mate, { depth: 22, mate: -11 });
assert.equal(evaluatePosition(turnSix, book, false, mate).label, '−M11');
assert(distance.next().done);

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
    const [id, [score]] = cases[Math.floor(cases.length * i / 4)];
    const s = decode(id);
    if (i % 2) {
      s.ply = 3;
      s.board = s.board.map(v => -v);
    }
    assert.deepEqual(result(analyze(s, i >= 2, score), rank), result(analyze(s, i >= 2), rank));
  }
}
console.log('Verified −M11 and shortest-win search against full analysis');
