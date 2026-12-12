import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initial, play } from '../web/game.mjs';
import { analyze, analyzeReply } from '../web/analysis.mjs';
import { analysisCache, analysisKey, replyBatches } from '../web/analysis-cache.mjs';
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

// A real game where red can finish in four turns. The instant fallback
// chooses D4. Both the human evaluator and separate reply batches find E3.
const replay = line => Array.from(line).reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());
const blue = replay('msmslrlrlnmnqhqhrglgrkmkqiqisfohriqcxbqbs');
const red = play(blue, 8).state;
const id = analysisKey(red, true);
const choose = prepared => firstMove(red, book, 18, prepared);
assert.equal(choose(), 18);
const evaluated = analysisCache();
for (const r of analyze(blue, true, undefined, undefined, { remember: evaluated.remember })) {
  if (r.mate) assert.equal(r.mate, -4);
}
assert.equal(evaluated.read(id).bound, -4);
assert.equal(choose(evaluated.read(id)), 14);
assert.equal(evaluated.read(analysisKey(red, false)), undefined);

const cache = analysisCache(), tables = {};
const batches = replyBatches(blue, cache);
for (const { replies, depth } of batches) {
  assert(replies.length <= 3);
  for (const child of replies) {
    const key = analysisKey(child, true);
    if (key !== id) continue;
    const result = analyzeReply(child, depth, tables);
    cache.remember(key, result);
    if (depth === 2) assert.equal(choose(result), 18); // Too shallow
    if (depth === 6) {
      assert(Number.isFinite(result.estimate));
      assert.equal(choose(result), 14); // Deeper, rotated opening
      assert.equal(analyzeReply(child, depth + 1, tables, 1), undefined);
      assert.equal(cache.read(key).depth, 6);
    }
  }
}
assert.deepEqual(cache.read(id), { depth: 7, mate: -4, move: 14 });
assert.equal(choose(cache.read(id)), 14);
assert.equal(choose({ mate: -4, move: 8 }), 18); // Illegal on this board
assert.equal(choose({ bound: 4, move: 14 }), 18); // No proven defense
const guaranteed = replay('mbmbhchgha');
assert.equal(firstMove(guaranteed, book, 1, { depth: 12, estimate: -0.9, move: 8 }), 6);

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
console.log('Verified instant fallback, prepared replies and independent evaluation downloads');
