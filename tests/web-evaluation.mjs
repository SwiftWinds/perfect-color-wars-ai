import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, legal, play, winner } from '../web/game.mjs';
import { firstMove } from '../web/first.mjs';
import { evaluatePosition } from '../web/evaluation.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL('../proofs/' + name, import.meta.url)));
const book = read('book.json');
Object.assign(book.entries, read('first.json'));
const history = text => [...text].reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());

// Book results flip with the seat, including before either player has moved.
for (const [text, secondWins] of [['', true], ['m', true], ['mq', true], ['ma', false], ['my', false]]) {
  for (const second of [true, false]) {
    assert.deepEqual(evaluatePosition(history(text), book, second), second === secondWins
      ? { percent: 100, label: 'You can force a win' }
      : { percent: 0, label: 'AI can force a win' });
  }
}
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
assert.equal(evaluatePosition(attack, book, true).label, 'AI can force a win');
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
const ahead = evaluatePosition(defense, book, true);
const behind = evaluatePosition(defense, book, false);
assert.match(ahead.label, /^\+\d\.\d$/);
assert.equal(behind.label, '−' + ahead.label.slice(1));
assert(ahead.percent > 50 && ahead.percent < 100);
assert.equal(ahead.percent + behind.percent, 100);
console.log('Verified fast replies and human advantage in both seats');
