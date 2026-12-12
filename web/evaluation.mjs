import { adjacent, initial, key, legal, play, winner } from './game.mjs';
import { lookup, maps } from './first.mjs';

// Exact distances, independently checked by tests/web-opening.mjs and
// scripts/verify-opening.mjs. A strategy-book rank alone is only a ceiling.
// Count turns by player two, including that player's opening placement.
const openingLines = [
  // Placement pair, winning turns, then the continuation after both
  // bursts. The final square is a hint, not another solved position.
  [[0, 6], 2], [[1, 7], 5, [0]], [[2, 6], 8, [3]], [[6, 12], 12, [1]],
  [[7, 13], 19, [2]], [[12, 16], 19, [7, 11, 7, 17, 7, 11, 2]]
];
// The game key normalizes the player to move. Distances here always
// count turns by player two, so keep the turn number as well.
const openingKey = state => state.ply + '/' + key(state);
let openings;
function indexOpenings() {
  const table = new Map();
  for (const [[first, reply], turns, rest = []] of openingLines) {
    for (const map of maps) {
      let state = initial();
      // Each player’s first burst is their only legal move.
      for (const square of [first, reply, first, reply, ...rest]) {
        const id = openingKey(state);
        if (!table.has(id)) {
          table.set(id, { turns: turns - Math.floor(state.ply / 2), move: map[square] });
        }
        state = play(state, map[square]).state;
        if (winner(state)) break;
      }
    }
  }
  // Center is a longest defense and matches the AI's first placement.
  table.set(openingKey(initial()), { turns: Math.max(...openingLines.map(([, n]) => n)), move: 12 });
  return table;
}

function openingEntry(state) {
  if (state.ply > 10) return;
  openings ??= indexOpenings();
  return openings.get(openingKey(state));
}

export function openingMove(state) {
  return openingEntry(state)?.move;
}

export function openingMate(state, second) {
  const turns = openingEntry(state)?.turns;
  if (turns) return second ? turns : -turns;
}

export const tileValue = (index, dots) => 8 + dots * dots + adjacent[index].length;

// Signed share of board strength for the first seat, not a win probability.
// Each tile gives a move. Charged tiles and bursts with more neighbors
// offer more ways to capture territory.
function balance({ board }) {
  let difference = 0, total = 0;
  for (let i = 0; i < board.length; i++) {
    const dots = board[i];
    if (!dots) continue;
    const weight = tileValue(i, dots);
    difference += Math.sign(dots) * weight;
    total += weight;
  }
  return total ? difference / total : 0;
}

function numeric(lead) {
  // One point equals five percentage points of bar width. Keep the
  // extremes reserved for proven wins, even for very lopsided estimates.
  const tenths = Math.round(Math.abs(lead) * 80);
  const sign = !tenths ? '' : lead > 0 ? '+' : '−';
  return { percent: Math.round(50 + 40 * lead), label: sign + (tenths / 10).toFixed(1) };
}

// A rank counts individual moves by both sides. One winning choice is
// enough. A loss requires a proof for every move, including the slowest.
export function positionProof(state, book) {
  if (state.ply < 2 || winner(state)) return;
  let best = book && lookup(state, book);
  let longest = 0, defense, allLose = true;
  for (const move of legal(state)) {
    const child = play(state, move).state;
    if (winner(child)) return { score: 1, move, rank: 1 };
    const reply = book && lookup(child, book);
    if (reply?.score === 1) {
      if (reply.rank > longest) {
        longest = reply.rank;
        defense = move;
      }
    } else {
      allLose = false;
      if (reply && (!best || reply.rank + 1 < best.rank)) {
        best = { score: 1, move, rank: reply.rank + 1 };
      }
    }
  }
  if (allLose && (!best || longest + 1 < best.rank)) return { score: -1, move: defense, rank: longest + 1 };
  return best;
}

// A one-move estimate while the worker starts, or if workers are unavailable.
// Immediate wins and known strategies always take precedence.
export function quickMove(state) {
  const mover = state.ply % 2 ? -1 : 1;
  let best, value = -Infinity;
  for (const move of legal(state)) {
    const next = play(state, move).state;
    const score = winner(next) ? 1 : mover * balance(next);
    if (score > value) {
      value = score;
      best = move;
    }
  }
  return best;
}

export function signedBound(state, second, proof) {
  if (!proof) return;
  const sign = state.ply % 2 === Number(second) ? proof.score : -proof.score;
  return sign * Math.ceil(proof.rank / 2);
}

// Worker restarts and optional downloads can report results out of order.
// Keep the deepest estimate and the shortest guarantee independently.
export function mergeAnalysis(previous, update, humanTurn = true) {
  if (!previous) return update;
  if (!update || previous.mate) return previous;
  if (update.mate) return update;
  const deeper = (update.depth ?? 0) > (previous.depth ?? 0);
  const tighter = update.bound && (!previous.bound || Math.abs(update.bound) < Math.abs(previous.bound));
  const fillsMove = update.bound && update.bound === previous.bound && previous.move == null && update.move != null;
  if (!deeper && !tighter && !fillsMove) return previous;
  const next = { ...(deeper ? update : previous) };
  next.bound = tighter ? update.bound : previous.bound;
  // When defending, the deepest completed search supplies a move that
  // survives that horizon. A new ceiling cannot replace that defense.
  if (next.bound && (next.bound > 0) !== humanTurn && next.depth && next.move != null) return next;
  // Only the move that proved a win can accompany its guarantee. A
  // continuation can have a known ceiling before we have its next move.
  if (tighter || fillsMove) {
    if (update.move != null) next.move = update.move;
    else delete next.move;
  } else if (previous.bound && (update.bound !== previous.bound || update.move == null)) {
    if (previous.move != null) next.move = previous.move;
    else delete next.move;
  }
  return next;
}

export function evaluatePosition(state, book, second, analysis) {
  const human = second ? -1 : 1;
  const end = winner(state);
  if (end) return end === human
    ? { percent: 100, label: 'You won' }
    : { percent: 0, label: 'AI won' };

  const turns = analysis?.mate ?? openingMate(state, second) ??
    (analysis && 'bound' in analysis ? analysis.bound : signedBound(state, second, positionProof(state, book)));
  if (turns) return turns > 0
    ? { percent: 100, label: 'M' + turns }
    : { percent: 0, label: '−M' + Math.abs(turns) };

  return numeric(analysis?.estimate ?? (state.ply < 2 ? 0 : human * balance(state)));
}

// Optional analysis data never blocks the computer's move. Share a pending
// download and allow a failed request to be retried on the next position.
const downloads = new WeakMap();
function loadIndex(book, name, path, read) {
  if (book[name]) return Promise.resolve(false);
  if (!downloads.has(book)) downloads.set(book, new Map());
  const pending = downloads.get(book);
  if (!pending.has(name)) {
    const download = fetch(path).then(async response => {
      if (!response.ok) return false;
      const index = await read(response);
      if (!index) return false;
      book[name] = index;
      return true;
    }).catch(() => false).finally(() => pending.delete(name));
    pending.set(name, download);
  }
  return pending.get(name);
}

export function loadBounds(book) {
  return loadIndex(book, 'bounds', './bounds.json', response => response.json());
}

export function loadLines(book, opening) {
  if (![2, 6, 8, 10, 14, 16, 18, 22].includes(opening)) return Promise.resolve(false);
  return loadIndex(book, 'lines', './lines.bin', async response => {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength && !(bytes.byteLength % 12)) return new DataView(bytes);
  });
}
