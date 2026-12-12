import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, winner, legal, play, key, decode, aiMove } from '../web/game.mjs';
import { firstMove } from '../web/first.mjs';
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
    // Leave the book and exercise the search.
    for (let i = 0; i < 6 && !winner(state); i++) {
      const move = state.ply % 2 ? legal(state)[0] : firstMove(state, book, reply);
      state = play(state, move).state;
    }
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
