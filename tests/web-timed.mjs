import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initial, play, legal } from '../web/game.mjs';
import { timedMove, THINK_MS } from '../web/timed.mjs';
import { fallbackMove } from '../web/evaluation.mjs';

const data = name => JSON.parse(readFileSync(new URL('../proofs/' + name, import.meta.url)));
const book = data('book.json');
Object.assign(book.entries, data('first.json'));
const history = path => [...path].reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());
const edge = history('mcmc');
const fallback = { move: fallbackMove(edge, book), rank: Infinity };
assert(legal(edge).includes(fallback.move));

const workers = [];
let downloads = 0, canceled = 0;
globalThis.fetch = (_, { signal }) => new Promise((resolve, reject) => {
  downloads++;
  signal.addEventListener('abort', () => {
    canceled++;
    reject(signal.reason);
  });
});
globalThis.Worker = class {
  constructor() { workers.push(this); }
  postMessage({ state }) { assert.deepEqual(state, edge); }
  terminate() { this.stopped = true; }
};
const signal = new AbortController().signal;
const loaded = { ...book, lines: new DataView(new ArrayBuffer(0)) };
const query = (s = signal) => timedMove(edge, loaded, 2, 14, s);
assert.equal((await timedMove(history('mc'), book, 2, Infinity, signal)).move, 12);
assert.equal(downloads, 0);
assert.equal(workers.length, 0);

const proved = query();
workers.at(-1).onmessage({ data: { answer: { move: 11, rank: 7 } } });
assert.deepEqual(await proved, { move: 11, rank: 7 });
assert(workers.at(-1).stopped);

const failed = query();
workers.at(-1).onerror();
assert.deepEqual(await failed, fallback);
assert(workers.at(-1).stopped);

const undo = new AbortController();
const canceledSearch = query(undo.signal);
undo.abort();
assert.equal(await canceledSearch, null);
assert(workers.at(-1).stopped);
const canceledDownload = new AbortController();
const restart = timedMove(edge, book, 2, 14, canceledDownload.signal);
canceledDownload.abort();
assert.equal(await restart, null);
assert.equal(canceled, 1);

// Run the actual timer once with a stalled download and a silent worker.
// Neither needs to report progress or cooperate with cancellation.
const started = performance.now();
const results = await Promise.all([timedMove(edge, book, 2, 14, signal), query()]);
assert.deepEqual(results, [fallback, fallback]);
assert(performance.now() - started >= THINK_MS - 20);
assert.equal(downloads, 2);
assert.equal(canceled, 2);
assert.equal(workers.length, 4);
assert(workers.every(worker => worker.stopped));
console.log('Verified timed replies, proof priority, worker failure, cancellation and cleanup');
