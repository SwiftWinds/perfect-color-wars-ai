import { adjacent, initial, key, legal, play, winner } from './game.mjs';
import { lookup, maps } from './first.mjs';

// Exact distances, independently checked by tests/web-opening.mjs and
// scripts/verify-opening.mjs. A strategy-book rank alone is only a ceiling.
// Count turns by player two, including that player's opening placement.
const openingLines = [
  // Placement pair, total winning turns, and any further proved continuation.
  [[0, 6], 2], [[1, 7], 5], [[2, 6], 8], [[6, 12], 12], [[7, 13], 19],
  [[12, 16], 19, [7, 11, 7, 17, 7, 11]]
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
        state = play(state, map[square]).state;
        if (winner(state)) break;
        table.set(openingKey(state), turns - Math.floor(state.ply / 2));
      }
    }
  }
  table.set(openingKey(initial()), Math.max(...openingLines.map(([, turns]) => turns)));
  return table;
}

export function openingMate(state, second) {
  if (state.ply > 10) return;
  openings ??= indexOpenings();
  const turns = openings.get(openingKey(state));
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

export function evaluatePosition(state, book, second, analysis) {
  const human = second ? -1 : 1;
  const end = winner(state);
  if (end) return end === human
    ? { percent: 100, label: 'You won' }
    : { percent: 0, label: 'AI won' };

  const mate = analysis?.mate ?? openingMate(state, second);
  if (mate) {
    const moves = Math.abs(mate);
    return mate > 0
      ? { percent: 100, label: 'M' + moves }
      : { percent: 0, label: '−M' + moves };
  }

  const mover = state.ply % 2 ? -1 : 1;
  // Book scores refer to the side to move, including on the empty board.
  let forced = book && lookup(state, book)?.score;
  if (!forced && state.ply >= 2) {
    const outcomes = legal(state).map(move => {
      const child = play(state, move).state;
      if (winner(child)) return 1;
      return book ? -(lookup(child, book)?.score ?? 0) : 0;
    });
    forced = Math.max(...outcomes);
  }
  if (forced) return mover * forced === human
    ? { percent: 100, label: 'You can force a win' }
    : { percent: 0, label: 'AI can force a win' };

  return numeric(analysis?.estimate ?? (state.ply < 2 ? 0 : human * balance(state)));
}

// Optional analysis data never blocks the computer's move. Share a pending
// download and allow a failed request to be retried on the next position.
const downloads = new WeakMap();
export async function loadLines(book, opening) {
  if (book.lines || ![2, 6, 8, 10, 14, 16, 18, 22].includes(opening)) return false;
  if (!downloads.has(book)) {
    const download = fetch('./lines.bin').then(async response => {
      if (!response.ok) return false;
      const bytes = await response.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength % 12) return false;
      book.lines = new DataView(bytes);
      return true;
    }).catch(() => false).finally(() => downloads.delete(book));
    downloads.set(book, download);
  }
  return downloads.get(book);
}
