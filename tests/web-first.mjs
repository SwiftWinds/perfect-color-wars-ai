import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, play } from '../web/game.mjs';
import { firstMove } from '../web/first.mjs';
import { loadBounds, loadLines } from '../web/evaluation.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL('../proofs/' + name, import.meta.url)));
const book = read('book.json');
Object.assign(book.entries, read('first.json'));

// Unfamiliar boards use the last fully searched depth. Check all four
// edge orientations, diagonal deviations and a forced tactical win.
const cases = {
  mcmc: 11, mkmk: 17, momo: 7, mwmw: 13,
  mqmqhp: 7, mqmqhv: 7, mqmqhlhrhlcr: 8,
  mqmqhlhvnlhkgvgrnpbkbrnqbpcqcghqfpapbqcrcwdrdxgk: 7
};
function verifyReplies() {
  for (const [history, expected] of Object.entries(cases)) {
    const moves = Array.from(history, c => c.charCodeAt(0) - 97);
    const state = moves.reduce((s, m) => play(s, m).state, initial());
    const before = structuredClone(state);
    assert.equal(firstMove(state, book, moves[1]), expected, history);
    assert.deepEqual(state, before);
  }
}

// A slow or failed evaluation download must never block or change play.
let downloads = 0, finish;
globalThis.fetch = () => {
  downloads++;
  return new Promise(resolve => { finish = resolve; });
};
assert.equal(await loadLines(book, 0), false);
assert.equal(downloads, 0);
const waiting = loadLines(book, 16);
const shared = loadLines(book, 8);
verifyReplies();
assert.equal(downloads, 1);
finish({ ok: false });
assert.deepEqual(await Promise.all([waiting, shared]), [false, false]);
const retry = loadLines(book, 16);
finish({ ok: true, arrayBuffer: async () => new ArrayBuffer(12) });
assert(await retry);
assert.equal(await loadLines(book, 16), false);
assert.equal(downloads, 2);
const extra = loadBounds(book);
const sharedExtra = loadBounds(book);
assert.equal(downloads, 3);
finish({ ok: false });
assert.deepEqual(await Promise.all([extra, sharedExtra]), [false, false]);
const retryExtra = loadBounds(book);
const { openingBounds } = await import('../scripts/check-opening.mjs');
finish({ ok: true, json: openingBounds });
assert(await retryExtra);
assert.equal(await loadBounds(book), false);
assert.equal(downloads, 4);
verifyReplies();
console.log('Verified fixed-budget replies and independent evaluation downloads');
