import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, key, legal, play, winner } from '../web/game.mjs';
import { firstMove, lookup } from '../web/first.mjs';
import { evaluatePosition, mergeAnalysis, positionProof, quickMove } from '../web/evaluation.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL('../proofs/' + name, import.meta.url)));
const book = read('book.json');
Object.assign(book.entries, read('first.json'));
const history = text => [...text].reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());

// A proof supplies a guaranteed number of the winner's remaining turns,
// even before the shortest distance is known. Include reflected boards.
for (const [text, secondWins, count] of [['ma', false, 12], ['my', false, 12], ['mqmqhlhrnr', true, 17]]) {
  for (const second of [true, false]) {
    assert.deepEqual(evaluatePosition(history(text), book, second), second === secondWins
      ? { percent: 100, label: 'M' + count }
      : { percent: 0, label: '−M' + count });
  }
}

// A partial set of winning replies cannot certify a loss. Once complete,
// the opponent must be able to handle even the longest defense.
const lost = history('mqmqhlhrnr');
const entries = {};
for (const move of legal(lost)) {
  assert.equal(positionProof(lost, { entries }), undefined);
  const id = key(play(lost, move).state);
  entries[id] = book.entries[id];
}
const longest = Math.max(...Object.values(entries).map(row => row[2]));
const delayed = positionProof(lost, { entries });
assert.deepEqual(delayed, { score: -1, move: 7, rank: longest + 1 });
assert.equal(entries[key(play(lost, delayed.move).state)][2], longest);
const win = history('mqmqhlhrhlc');
const child = play(win, 12).state;
const id = key(child);
const reply = lookup(child, book);
assert.deepEqual(positionProof(win, { entries: { [id]: [reply.score, reply.move, reply.rank] } }),
  { score: 1, move: 12, rank: reply.rank + 1 });

// A download or resumed worker can improve the distance at a lower depth.
// Later estimates and weaker bounds never erase that improvement.
for (const sign of [-1, 1]) {
  let current = { depth: 13, bound: sign * 17 };
  current = mergeAnalysis(current, { depth: 5, bound: sign * 14 });
  assert.deepEqual(current, { depth: 13, bound: sign * 14 });
  current = mergeAnalysis(current, { depth: 15, bound: sign * 16 });
  assert.deepEqual(current, { depth: 15, bound: sign * 14 });
  current = mergeAnalysis(current, { depth: 16, estimate: -0.15 });
  assert.equal(current.bound, sign * 14);
  const exact = { depth: 25, mate: sign * 14 };
  assert.equal(mergeAnalysis(current, exact), exact);
  assert.equal(mergeAnalysis(exact, { depth: 27, bound: sign * 15 }), exact);
}
// A shorter proof keeps the move that earned it, even if the prior
// worker reaches a deeper horizon. Move zero is a valid recommendation.
const improved = mergeAnalysis({ depth: 11, bound: 27, move: 12 }, { bound: 14, move: 8 });
assert.equal(improved.move, 8);
assert.equal(mergeAnalysis(improved, { depth: 13, bound: 17, move: 12 }).move, 8);
assert.equal(mergeAnalysis(improved, { depth: 13, estimate: 0.4, move: 11 }).move, 8);
assert.equal(mergeAnalysis(improved, { depth: 13, bound: 10, move: 0 }).move, 0);
assert.equal(mergeAnalysis(improved, { depth: 13, mate: 7, move: 2 }).move, 2);
assert.equal(mergeAnalysis({ depth: 2, bound: -4, move: 3 }, { depth: 4, bound: -4, move: 0 }).move, 0);

assert.equal(firstMove(initial(), book), 12);
assert.equal(firstMove(history('mymy'), book, 24), 17); // Reflected proof
for (const reply of legal(history('m'))) {
  let state = play(history('m'), reply).state;
  assert.equal(firstMove(state, book, reply), 12);
  while (!winner(state) && state.ply < 80) {
    const move = state.ply % 2 ? legal(state)[0] : firstMove(state, book, reply);
    if (state.ply % 2 === 0) assert.equal(firstMove(state, book, reply), move);
    state = play(state, move).state;
  }
}

// Real continuations outside the basic book. Take the only immediate win,
// and in a different game avoid the only move that loses on the next reply.
const attack = history('mqmqhphvhpmvnpnrgrcwilcq');
assert.equal(firstMove(attack, book, 16), 13);
assert.equal(quickMove(attack), 13);
assert.equal(positionProof(attack, book).move, 13);
assert.equal(evaluatePosition(attack, book, true).label, '−M1');
const end = play(attack, 13).state;
assert.deepEqual(evaluatePosition(end, book, true), { percent: 0, label: 'AI won' });
assert.deepEqual(evaluatePosition(end, book, false), { percent: 100, label: 'You won' });
assert.throws(() => firstMove(end, book));
assert.throws(() => firstMove(history('m'), book));

const defense = history('mqmqnlnrnlsroqovogimts');
assert.deepEqual(legal(defense), [8, 9]);
const loses = move => {
  const child = play(defense, move).state;
  return legal(child).some(m => winner(play(child, m).state));
};
assert(loses(8) && !loses(9));
assert.equal(firstMove(defense, book, 16), 9);

assert.deepEqual(evaluatePosition(history('mcmc'), book, true), { percent: 51, label: '+0.1' });
assert.deepEqual(evaluatePosition(history('mcmc'), book, true, { estimate: 0 }), { percent: 50, label: '0.0' });
assert(legal(defense).includes(quickMove(defense)));
assert.equal(quickMove(end), undefined);
const ahead = evaluatePosition(defense, book, true);
const behind = evaluatePosition(defense, book, false);
assert.match(ahead.label, /^\+\d\.\d$/);
assert.equal(behind.label, '−' + ahead.label.slice(1));
assert(ahead.percent > 50 && ahead.percent < 100);
assert.equal(ahead.percent + behind.percent, 100);
console.log('Verified fast replies and human advantage in both seats');
