import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, winner, legal, play, key, decode, aiMove } from '../web/game.mjs';
const book = JSON.parse(fs.readFileSync(new URL('../proofs/book.json', import.meta.url)));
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
console.log(JSON.stringify({verifiedBookPositions:Object.keys(book.entries).length,openingsWon:25,longestGame:longest}));
