import { analysisKey } from './analysis-cache.mjs';
import { loadBounds, loadLines, openingMove, positionProof } from './evaluation.mjs';
import { provenMove } from './first.mjs';
import { legal, winner } from './game.mjs';

// Trust only completed worker proofs from this game. Keep them separate
// from estimates, editable browser storage and the evictable analysis log.
export function provenReplies() {
  const replies = new Map();
  function remember(id, line) {
    const turns = line.mate ?? line.bound;
    if (!id.startsWith('ai/') || line.move == null || !(turns < 0 || line.mate > 0)) return;
    const rank = turns < 0 ? -2 * turns - 1 : 0;
    const old = replies.get(id);
    if (!old || rank < old.rank || (rank === old.rank && line.mate)) {
      replies.set(id, { move: line.move, rank, mate: line.mate });
    }
  }
  return {
    remember,
    clear: () => replies.clear(),
    find(state, limit = Infinity) {
      const ready = replies.get(analysisKey(state, true));
      if (ready && ready.rank <= limit && legal(state).includes(ready.move)) return ready;
    }
  };
}

// The first seat has no guaranteed win from the start. Preserve the best
// possible outcome (win, draw, loss), including after an opponent mistake.
export function perfectBookMove(state, book, reply, limit = Infinity) {
  if (state.ply % 2 || winner(state)) throw new Error('Expected a first-player turn');
  const opening = openingMove(state);
  if (opening != null) return { move: opening, rank: 0 };
  const moves = legal(state);
  if (moves.length === 1) return { move: moves[0], rank: 0 };

  const proof = positionProof(state, book);
  if (proof?.score === 1 && proof.rank <= limit) return { move: proof.move, rank: proof.rank };
  // An earlier search may have proved a shorter route than this book.
  // Require the worker to keep that guarantee instead of resetting it.
  if (Number.isFinite(limit)) return null;
  if (proof) return { move: proof.move, rank: 0 };
  const move = provenMove(state, book, reply);
  return move == null ? null : { move, rank: 0 };
}

// Cancellation covers both the optional downloads and the CPU search.
// A failed download only removes shortcuts. It never authorizes a guess.
export async function perfectReply(state, book, reply, limit, signal, progress, remember) {
  if (signal.aborted) return null;
  const known = perfectBookMove(state, book, reply, limit);
  if (known) return known;
  const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const loaded = await Promise.race([cancelled, Promise.all([loadBounds(book), loadLines(book, reply)])]);
  if (signal.aborted) return null;
  if (loaded.some(Boolean)) {
    const indexed = perfectBookMove(state, book, reply, limit);
    if (indexed) return indexed;
  }

  const worker = new Worker(new URL('./perfect-worker.mjs', import.meta.url), { type: 'module' });
  try {
    const result = new Promise((resolve, reject) => {
      worker.onmessage = ({ data: { answer, visits, lines } }) => {
        if (signal.aborted) return;
        if (!answer) return progress(visits);
        if (remember && lines) for (const [id, line] of lines) remember(id, line);
        resolve(answer);
      };
      worker.onerror = worker.onmessageerror = reject;
      worker.postMessage({ state, limit, book });
    });
    return await Promise.race([cancelled, result]);
  } finally {
    worker.terminate();
  }
}
