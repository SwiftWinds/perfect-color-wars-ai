import assert from 'node:assert/strict';
import { alternatives, candidates } from '../web/alternatives.mjs';
import { analyze } from '../web/analysis.mjs';
import {
  analysisCache, analysisKey, continuation, resumeAnalysis, searchProof
} from '../web/analysis-cache.mjs';
import { mergeAnalysis } from '../web/evaluation.mjs';
import { decode, initial, key, legal, play, winner } from '../web/game.mjs';

const replay = moves => moves.reduce((state, m) => play(state, m).state, initial());
const game = [12,6,12,6,13,7,13,11,13,7,14,8,14,12,18,6,18,2,14,2,13,2,19,6,18];
const seven = replay(game), reply = play(seven, 12).state;
const six = play(reply, 19).state, four = play(reply, 23).state;
assert.equal(key(seven), '13ae39a64f60db2c36d3');
assert.equal(key(six), '13d2bb1cb2685cc5b6d2');
assert.deepEqual(legal(reply), [19, 23]);
const id = s => analysisKey(s, true);
const cache = analysisCache(), tables = {};
const search = analyze(seven, true, undefined, undefined, { remember: cache.remember, tables });
for (const result of search) {
  cache.record(id(seven), result);
  // Simulate reply searches evicting the previous iteration's preferred move.
  if (result.depth === 12) tables.scores.fill(undefined);
}
const best = cache.read(id(seven));
assert.deepEqual(best, { depth: 13, mate: 7, move: 12 });
assert.deepEqual(cache.read(id(reply)), { depth: 12, mate: 6, move: 19 });
assert.deepEqual(cache.read(id(six)), { depth: 11, mate: 6, move: 9 });
assert.equal(cache.read(analysisKey(seven, false)), undefined);
assert.deepEqual(cache.read(id(replay(game))), best);
assert.deepEqual(cache.record(id(six), { estimate: 0.75, depth: 6, move: 12 }),
  { depth: 11, mate: 6, move: 9 });

// An alternative defense can shorten the win. A cutoff cannot certify
// the longest defense, and a different attack cannot inherit M6.
assert.equal(continuation(seven, true, best, 8), undefined);
const carry = continuation(seven, true, best, 12);
assert.deepEqual(carry, { bound: 6 });
for (const m of legal(reply)) assert.deepEqual(continuation(reply, true, carry, m), carry);
assert.deepEqual(continuation(seven, false, { mate: -7, move: 12 }, 12), { bound: -6 });
assert.deepEqual(continuation(reply, false, { bound: -6 }, 23), { bound: -6 });
const alternative = cache.record(id(four), carry);
assert(!alternative.mate);
const faster = [...analyze(four, true, searchProof(four, true, alternative), undefined,
  { after: alternative.depth, tables, remember: cache.remember })].at(-1);
assert.equal(faster.mate, 4);
assert.equal(faster.move, 13);
assert.equal(cache.record(id(four), faster).mate, 4);
assert.equal(cache.record(id(four), carry).mate, 4);

// Turn 18. The evaluator's chosen attack is only one of 15 ways to
// force M2. Check the animation-time result against the full game rules.
const two = replay([...game, 12,19,9,14,9,24,12,24,22,23]);
const attack = [...analyze(two, true)].at(-1);
assert.deepEqual(attack, { depth: 3, mate: 2, move: 3 });
assert.equal(continuation(two, true, attack, 22), undefined);
for (const m of legal(two)) {
  const red = play(two, m).state;
  const winsNext = legal(red).every(n => {
    const blue = play(red, n).state;
    return legal(blue).some(i => winner(play(blue, i).state) === -1);
  });
  assert.equal(winsNext, m !== 13 && m !== 18);
  const result = resumeAnalysis(red, true, null, { depth: 1, estimate: 0.76 });
  assert.equal(result.mate === 1, winsNext);
}
const bottom = play(two, 22).state;
assert.deepEqual(legal(bottom), [23, 24]);
for (const n of legal(bottom)) assert.equal(winner(play(play(bottom, n).state, 22).state), -1);

// Only proven moves can accompany an inherited guarantee. Equal bounds
// can fill in a missing move even after a deeper search has begun.
const inherited = mergeAnalysis({ depth: 4, estimate: 0.7, move: 12 }, carry);
assert.equal(inherited.move, undefined);
assert.equal(mergeAnalysis(inherited, { depth: 5, estimate: 0.8, move: 3 }).move, undefined);
assert.equal(mergeAnalysis(inherited, { bound: 6, move: 0 }).move, 0);
assert.equal(mergeAnalysis(inherited, { bound: 7, move: 0 }).move, undefined);
assert.equal(mergeAnalysis(inherited, { bound: 5, move: 1 }).move, 1);

// When a download proves a loss, keep the defense that actually survived
// the completed horizon. The book's first move would lose a turn earlier.
const defense = decode('1561bc5a6c20db4db6db');
const book = { entries: { [key(defense)]: [-1, 0, 8] } };
const full = [...analyze(defense, false)];
const defending = resumeAnalysis(defense, false, book, full[5]);
assert.equal(defending.move, 5);
assert.equal(defending.bound, -4);
const resumed = [...analyze(defense, false, searchProof(defense, false, defending), book,
  { after: defending.depth, tables })];
assert.deepEqual(resumed, [full.at(-1)]);
assert.equal([...analyze(play(defense, 0).state, false)].at(-1).mate, -3);

// Resume numeric and certified searches at their next unsearched depth.
const numeric = analyze(seven, true, undefined, undefined, { after: 9, tables });
assert.equal(numeric.next().value.depth, 10);
assert.deepEqual([...numeric].at(-1), best);
const proof = { score: 1, rank: 13, move: 12 };
const known = analyze(seven, true, proof, undefined, { after: 7, tables });
assert.equal(known.next().value.depth, 9);
assert.equal([...known].at(-1).mate, 7);

// Persist completed results across reloads, with a separate budget for
// played positions. A different build or broken save must start clean.
const snapshot = cache.snapshot('v1');
const reload = analysisCache();
reload.restore(snapshot, 'v2');
reload.restore('{', 'v1');
assert.equal(reload.read(id(seven)), undefined);
reload.restore(snapshot, 'v1');
assert.deepEqual(reload.read(id(seven)), best);
assert.equal(reload.read(id(six)).mate, 6);
for (let n = 0; n < 8200; n++) reload.remember('human/' + n, { depth: 1, estimate: 0, move: 0 });
assert.equal(reload.read('human/0'), undefined);
assert.deepEqual(reload.read(id(seven)), best);
console.log('Verified M7 continuations, both defenses, depth reuse, Undo and saved analysis');

// Multiple winning choices have independent distances, including after reload.
const end = replay([...game, 12,19,9,14,9,24,12,24,22,23]);
const choices = analysisCache();
const childId = (s, m) => id(play(s, m).state);
function searchChoices(state, maxDepth) {
  for (const { id, result } of alternatives(candidates(state, true, choices), true)) {
    if (result.depth > maxDepth) break;
    choices.rememberWin(id, result);
  }
}
searchChoices(end, 2);
assert.deepEqual(legal(end).filter(m => choices.read(childId(end, m))?.mate === 1),
  [1,2,3,4,5,6,7,8,9,10,11,12,16,19,22]);
for (const move of [13,18]) assert(!choices.read(childId(end, move))?.mate);
for (let i = 0; i < 9000; i++) choices.remember('ai/' + i, { depth: 2, estimate: 0, move: 1 });
const restored = analysisCache();
restored.restore(choices.snapshot('test'), 'test');
assert.equal(restored.read(childId(end, 22)).mate, 1);
assert.equal(restored.read(childId(end, 13)), undefined);
const pair = candidates(six, true, choices);
for (const [key, { move }] of pair) if (![9,12].includes(move)) pair.delete(key);
for (const { id, result } of alternatives(pair, true)) choices.rememberWin(id, result);
assert.equal(choices.read(childId(six, 9)).mate, 5);
assert.equal(choices.read(childId(six, 12)).mate, 6);
console.log('Verified alternative wins, independent counts and reload');
