import { firstMove } from './first.mjs';
import { fallbackMove } from './evaluation.mjs';

export const THINK_MS = 1500;

// Reloaded positions and live searches share one optional proof download.
// Keep the promise out of the book, which is cloned into a worker.
const downloads = new WeakMap();
export async function loadLines(book, opening, signal) {
  if (book.lines || ![2, 6, 8, 10, 14, 16, 18, 22].includes(opening)) return false;
  if (!downloads.has(book)) {
    const clear = () => {
      if (downloads.get(book) === download) downloads.delete(book);
      signal?.removeEventListener('abort', clear);
    };
    const download = fetch('./lines.bin', { signal }).then(async response => {
      if (!response.ok) return false;
      const bytes = await response.arrayBuffer();
      if (signal?.aborted || !bytes.byteLength || bytes.byteLength % 12) return false;
      book.lines = new DataView(bytes);
      return true;
    }).catch(() => false).finally(clear);
    signal?.addEventListener('abort', clear);
    downloads.set(book, download);
  }
  return downloads.get(book);
}

// One clock covers the optional proof download, worker startup and search.
// The worker's exact solver never returns an unproved result. Only this
// timed policy can choose a fallback, which inherits no previous win bound.
export async function timedMove(state, book, opening, bound, signal) {
  const deadline = performance.now() + THINK_MS;
  const known = () => {
    const move = firstMove(state, book, opening);
    return move === null ? null : { move, rank: state.ply <= 8 ? Infinity : bound };
  };
  if (signal.aborted) return null;
  const direct = known();
  if (direct) return direct;

  const fallback = { move: fallbackMove(state, book), rank: Infinity };
  const request = new AbortController();
  let worker, timer, cancel;
  const expired = () => signal.aborted || request.signal.aborted || performance.now() >= deadline;
  async function search() {
    if (!book.lines && await loadLines(book, opening, request.signal)) {
      if (expired()) return fallback;
      const answer = known();
      if (answer) return answer;
      fallback.move = fallbackMove(state, book);
    }
    if (expired()) return fallback;
    return new Promise(resolve => {
      worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data.answer) resolve(expired() ? fallback : {
          move: data.answer.move, rank: data.answer.rank || bound
        });
      };
      worker.onerror = worker.onmessageerror = () => resolve(fallback);
      worker.postMessage({ state, bound, book });
    });
  }
  try {
    const stop = new Promise(resolve => {
      cancel = () => resolve(null);
      signal.addEventListener('abort', cancel);
      timer = setTimeout(resolve, Math.max(0, deadline - performance.now()), fallback);
    });
    return await Promise.race([stop, search().catch(() => fallback)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    request.abort();
    worker?.terminate();
  }
}
