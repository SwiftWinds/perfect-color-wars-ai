import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initial, key, legal, play, winner } from '../web/game.mjs';

// Each letter selects one legal player-two move on first visit. Replay
// every player-one defense in row-major order, keeping the longest reply.
// Traverse each certificate independently before sharing its bounds.
export function verifyOpening(root, choices, bounds = {}) {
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
    const score = s.ply % 2 ? 1 : -1;
    const moves = score === 1 ? [choices.charCodeAt(cursor++) - 97] : legal(s);
    let rank = 0, move;
    for (const m of moves) {
      const distance = 1 + visit(play(s, m).state);
      if (distance > rank) {
        rank = distance;
        move = m;
      }
    }
    ranks.set(id, rank);
    const old = bounds[id];
    if (old) assert.equal(old[0], score, 'Contradictory proofs at ' + id);
    if (!old || rank < old[2]) bounds[id] = [score, move, rank];
    return rank;
  }
  const distance = visit(root);
  assert.equal(cursor, choices.length);
  return { ranks, distance };
}

export function openingBounds() {
  const certificates = JSON.parse(readFileSync(new URL('../proofs/opening-mate.json', import.meta.url)));
  const bounds = {};
  for (const [pair, choices] of Object.entries(certificates)) {
    assert.match(pair, /^[a-y]{2}$/);
    const root = [...pair].reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());
    verifyOpening(root, choices, bounds);
  }
  return bounds;
}
