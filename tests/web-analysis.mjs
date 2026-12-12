import assert from 'node:assert/strict';
import { analyze } from '../web/analysis.mjs';
import { evaluatePosition } from '../web/evaluation.mjs';
import { initial, key, legal, play, winner } from '../web/game.mjs';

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
