import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, winner, legal, play, key, decode, aiMove } from '../web/game.mjs';
import { firstMove, provenMove, lineEntry } from '../web/first.mjs';
import { exactMove, exhaustive, pack, step } from '../web/exact.mjs';
import { analysisKey } from '../web/analysis-cache.mjs';
import { perfectBookMove, perfectReply, provenReplies } from '../web/perfect.mjs';
import { compileLines } from '../scripts/check-lines.mjs';
const book = JSON.parse(fs.readFileSync(new URL('../proofs/book.json', import.meta.url)));
const extra = JSON.parse(fs.readFileSync(new URL('../proofs/first.json', import.meta.url)));
for (const encoded of Object.keys(extra)) assert(!book.entries[encoded]);
Object.assign(book.entries, extra);
// Exhaustive verification of the policy in the independent browser engine.
for (const [encoded, [score, move, rank]] of Object.entries(book.entries)) {
  const state = decode(encoded);
  // Keys normalize the current player's color; decode as blue's turn for transitions.
  state.ply = state.ply < 2 ? state.ply : 2;
  if (state.ply === 1) state.board = state.board.map(v => -v);
  assert.equal(key(state), encoded);
  assert(legal(state).includes(move));
  assert.equal(Math.abs(score), 1);
  assert(Number.isInteger(rank) && rank > 0);
  assert.equal(score, rank % 2 ? 1 : -1);
  if (state.ply === 2) {
    for (const m of legal(state)) {
      const next = play(state, m).state;
      const packed = step(pack(state), m);
      if (winner(next)) assert.equal(packed.own, 0);
      else assert.deepEqual(packed, pack(next));
    }
  }
  for (const m of score === 1 ? [move] : legal(state)) {
    const child = play(state, m).state;
    const entry = winner(child) ? [-1, null, 0] : book.entries[key(child)];
    assert(entry, `Missing child ${encoded}/${m}`);
    assert.equal(entry[0], -score);
    assert(entry[2] < rank);
  }
}
let longest = 0;
for (let first = 0; first < 25; first++) {
  let state = play(initial(), first).state;
  while (!winner(state)) {
    let move;
    if (state.ply % 2) move = aiMove(state, book);
    else move = legal(state).sort((a,b) => book.entries[key(play(state,b).state)][2] - book.entries[key(play(state,a).state)][2])[0];
    state = play(state, move).state; assert(state.ply <= 72);
  }
  assert.equal(winner(state), -1); longest = Math.max(longest, state.ply);
}
console.log(JSON.stringify({verifiedBookPositions:Object.keys(book.entries).length - Object.keys(extra).length,firstPlayerPositions:Object.keys(extra).length,openingsWon:25,longestGame:longest}));

// The first player can punish corner and near-corner placements with a
// forced win. Check all human replies, including rotated/reflected games.
const opening = play(initial(), firstMove(initial(), book)).state;
assert.equal(opening.board[12], 3);
function checkWin(state, reply) {
  if (winner(state)) return assert.equal(winner(state), 1);
  assert(state.ply < 30);
  const moves = state.ply % 2 ? legal(state) : [firstMove(state, book, reply)];
  for (const move of moves) checkWin(play(state, move).state, reply);
}
for (const reply of legal(opening)) {
  let state = play(opening, reply).state;
  if ([2,10,14,22].includes(reply)) {
    // The next position after the forced bursts has no saved proof.
    for (const forced of [12, reply]) {
      assert.deepEqual(legal(state), [forced]);
      if (state.ply % 2 === 0) assert.equal(firstMove(state, book, reply), forced);
      state = play(state, forced).state;
    }
    assert.equal(provenMove(state, book, reply), null);
    assert.equal(firstMove(state, book, reply), { 2: 11, 10: 17, 14: 7, 22: 13 }[reply]);
  } else if ([6,8,16,18].includes(reply)) {
    const map = Array.from({length:25}, (_, i) =>
      (reply < 10 ? 4 - Math.floor(i/5) : Math.floor(i/5))*5 + (reply%5 === 3 ? 4 - i%5 : i%5));
    while (!winner(state)) {
      const move = state.ply % 2
        ? map[aiMove({ ...state, board: map.map(i => state.board[i]) }, book)]
        : firstMove(state, book, reply);
      state = play(state, move).state;
      assert(state.ply <= 72);
    }
    assert.equal(winner(state), -1);
  } else checkWin(state, reply);
}
console.log('Checked all 24 human placements against the first-player AI');

const history = text => [...text].reduce((s,c) => play(s, c.charCodeAt(0) - 97).state, initial());
const bytes = compileLines();
book.lines = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
for (let i = 0; i < bytes.length; i += 12) {
  const id = bytes.toString('hex', i, i + 10);
  const move = bytes.readInt8(i + 10);
  const row = lineEntry(book.lines, id, Math.abs(move) >> 5);
  assert.deepEqual(row, [Math.sign(move), (Math.abs(move) & 31) - 1, bytes[i + 11]]);
  if (book.entries[id]) assert.equal(book.entries[id][0], row[0]);
  // Check the shipped index after deduplication. Every human reply to
  // a forced win must still lead to a strictly shorter proof.
  if (move > 0 && move <= 25) {
    const after = play(decode(id), row[1]).state;
    for (const reply of legal(after)) {
      const next = play(after, reply).state;
      assert.equal(winner(next), 0);
      const child = lineEntry(book.lines, key(next), 0);
      assert(child && child[0] === 1 && child[2] <= row[2] - 2);
    }
  }
}
const lines = JSON.parse(fs.readFileSync(new URL('../proofs/first-lines.json', import.meta.url)));
for (const invalid of [{ win: false }, { choices: '' }, { choices: lines[0].choices + 'a' }]) {
  assert.throws(() => compileLines([{ ...lines[0], ...invalid }]));
}

// Losing continuations, alternative refutations and transpositions.
for (const [path, move] of Object.entries({
  mqmqhl: 7, mqmqhp: 13, mqmqhr: 7, mqmqhv: 13,
  mqmqhlhl: 7, mqmqhlhp: 13, mqmqhlhr: 7, mqmqhlhv: 13,
  mqmqhrhl: 7, mqmqhrhp: 13, mqmqhrhr: 7, mqmqhrhv: 13
})) {
  assert.equal(provenMove(history(path), book, 16), move, path);
}
for (const c of 'kpqv') assert.equal(provenMove(history('mqmqhlhlh' + c), book, 16), 12);
assert.equal(key(history('mqmqhlhlhrn')), key(history('mqmqhlhlnrh')));
assert.equal(book.entries[key(history('mqmqhlhlnrn'))][0], 1);
for (const x of 'pv') for (const y of 'lprv') {
  const path = 'mqmqh' + x;
  assert.equal(key(history(path + 'n' + y + 'h')), key(history(path + 'h' + y + 'n')));
  assert.equal(lineEntry(book.lines, key(history(path + 'h' + y + 'h')), 1)[0], 1);
}

// Real, reachable positions. Search with no book, and interrupt an
// unfinished query beyond the 12,000-node playing budget. It must not guess.
const interrupted = new Error('cancel');
assert.throws(() => exactMove(history('mcmc'), Infinity, n => {
  assert(n > 12000);
  throw interrupted;
}), e => e === interrupted);
assert.equal(exactMove(history('mqmqhlhrhlcr')).move, 8);
assert.equal(exactMove(history('mqmqhlhrhlcr'), Infinity, undefined, book).move, 8);
const won = history('mcmclhnhri');
const answer = exactMove(won);
assert.equal(answer.move, 13);
assert(answer.rank > 0);
assert.equal(answer.move, provenMove(won, book, 2));

// Cross-check arbitrary waves including repeated arrivals and edge losses.
let seed = 7219;
for (let i = 0; i < 4000; i++) {
  const state = { ply: 2 + i % 2, board: Array.from({length:25}, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % 7 - 3;
  }) };
  for (const move of legal(state)) {
    const next = play(state, move).state;
    const result = step(pack(state), move);
    if (winner(next)) assert.equal(result.own, 0);
    else assert.deepEqual(result, pack(next));
  }
}

// Independent finite graph fixtures exercise cycle and horizon handling.
function finish(edges) {
  const full = exhaustive('s', {
    key: id => id, legal: id => edges[id].map((_, i) => i),
    play: (id, move) => ({ state: edges[id][move] }), winner: id => id === 'end'
  });
  for (;;) {
    const result = full.next();
    if (result.done) return result.value;
  }
}
assert.deepEqual(finish({ s: ['lose','loop'], lose: ['end'], loop: ['s'] }), { move: 1, rank: 0 });
assert.deepEqual(finish({ s: ['loop','a'], loop: ['s'], a: ['b'], b: ['end'] }), { move: 1, rank: 3 });
const deep = { s: ['loop',1], loop: ['s'] };
for (let i = 1; i <= 12; i++) deep[i] = [i === 12 ? 'end' : i+1];
assert.deepEqual(finish(deep), { move: 1, rank: 13 });
console.log('Verified proof index, transpositions, exact search, waves, cycles and cancellation');

// Perfect mode uses a proof or waits, even when the normal AI already
// has a legal quick move. Check both the book and the shipped worker.
assert.equal(perfectBookMove(initial(), book).move, 12);
for (const reply of legal(opening)) {
  const placed = play(opening, reply).state;
  assert.equal(perfectBookMove(placed, book, reply).move, 12);
}
assert.equal(perfectBookMove(history('mqmqhp'), book, 16).move, 13);
assert.equal(firstMove(history('mqmqhp'), book, 16), 7);
assert.equal(perfectBookMove(history('mcmc'), book, 2), null);
const certified = perfectBookMove(won, book, 2);
assert.equal(certified.move, 13);
assert(certified.rank > 2);
assert.equal(perfectBookMove(won, book, 2, certified.rank - 2), null);

const replies = provenReplies();
let workerAnswer;
globalThis.self = { postMessage: message => {
  workerAnswer = message.answer;
  for (const [id, line] of message.lines ?? []) replies.remember(id, line);
} };
await import('../web/perfect-worker.mjs');
function solve(path) {
  replies.clear();
  workerAnswer = undefined;
  const state = history(path);
  assert.equal(perfectBookMove(state, book, path.charCodeAt(1) - 97), null);
  self.onmessage({ data: { state, book, limit: Infinity } });
  return workerAnswer;
}
// Walk every defense, with no further searches. A saved reply must
// actually win within its own count, even on transposed boards.
function verifyPlan(path, expected) {
  const answer = solve(path);
  assert.deepEqual(answer, expected);
  const seen = new Set();
  function visit(state, { move, rank }) {
    const human = play(state, move).state;
    if (winner(human)) return assert.equal(winner(human), 1);
    for (const defense of legal(human)) {
      const next = play(human, defense).state;
      assert.equal(winner(next), 0);
      const cached = replies.find(next, rank - 2);
      const reply = cached ?? perfectBookMove(next, book, path.charCodeAt(1) - 97, rank - 2);
      assert(reply?.rank && reply.rank <= rank - 2, 'Missing reply after ' + key(next));
      if (cached) assert.equal(replies.find(next, cached.rank - 2), undefined);
      if (seen.has(key(next))) continue;
      seen.add(key(next));
      visit(next, reply);
    }
  }
  visit(history(path), answer);
  assert(seen.size > 20);
}
verifyPlan('msmslrlrlnmnqhqhrglgrkmkqiqisfohriqcxbqbsi', { move: 14, rank: 7, mate: -4 });
verifyPlan('mcmclblhnhncnbigmd', { move: 14, rank: 33 });
const attack = history('mcmclblhnhncnbigmd');
const attackId = analysisKey(attack, true);
replies.remember(attackId, { move: 12, estimate: 0.6, depth: 14 });
replies.remember(attackId, { move: 12, bound: -40 });
assert.equal(replies.find(attack, 33).move, 14);
replies.clear();
assert.equal(replies.find(attack, Infinity), undefined);

// Turn 14, −M37. The left-edge defense preserves the full 37-turn
// ceiling. The other six have shorter replies in the verified index.
const turn14 = history('mgmgnhnbnhobococjgrgsisltmn');
assert.equal(legal(turn14).length, 7);
for (const defense of legal(turn14)) {
  const next = play(turn14, defense).state;
  const ready = perfectBookMove(next, book, 6, 73);
  assert(ready?.rank > 0 && ready.rank <= 73);
  if (defense === 5) assert.deepEqual(ready, { move: 19, rank: 73 });
  else assert(ready.rank < 73);
}
console.log('Verified all defenses in tactical, proof search and turn 14 strategies');
assert.deepEqual(solve('mqmqhlhrhlcr'), { move: 8, rank: 0 });
// The evaluator just improved an upper bound. Its new attack need
// not follow the old strategy, so verify all the way to elimination.
replies.clear();
let evaluation;
self.postMessage = ({ result, policy }) => {
  evaluation = result;
  for (const [id, line] of policy) replies.remember(id, line);
};
await import('../web/analysis-worker.mjs');
const defending = history('msmslrlrlnmnqhqhrglgrkmkqiqisfohriqcxbqbs');
self.onmessage({ data: {
  state: defending, second: true, incremental: true, perfect: true, proof: { score: -1, rank: 20 }
} });
while (!evaluation.mate && evaluation.depth < 8) self.onmessage({ data: {} });
assert.equal(evaluation.mate, -4);
function verifyImprovement(state, turns) {
  for (const move of legal(state)) {
    const next = play(state, move).state;
    const response = replies.find(next, 2 * turns - 1);
    assert(response?.rank, 'Missing shorter attack after ' + key(next));
    const child = play(next, response.move).state;
    if (!winner(child)) verifyImprovement(child, turns - 1);
    else assert.equal(winner(child), 1);
  }
}
verifyImprovement(defending, 4);
delete globalThis.self;

// Undo and mode changes must be able to interrupt even a stalled download.
const controller = new AbortController();
globalThis.fetch = () => new Promise(() => {});
const pending = perfectReply(history('mcmc'), book, 2, Infinity, controller.signal);
controller.abort();
assert.equal(await pending, null);
console.log('Verified perfect opening, proof limits, tactical and exact replies, and cancellation');
