import { key, legal, play, winner, adjacent } from './game.mjs';

// A transform takes a proof square to its displayed square. Search the
// original orientation first to preserve previously saved games.
export const maps = Array.from({ length: 8 }, (_, t) => adjacent.map((_, i) => {
  let r = Math.floor(i / 5), c = i % 5;
  if (t >= 4) c = 4 - c;
  for (let n = 0; n < t % 4; n++) [r, c] = [c, 4 - r];
  return r * 5 + c;
}));

// Keep the opening orientation fixed. Supplemental evaluation proofs
// can load at any time without affecting the move the computer plays.
function orientation(reply) {
  return maps.find(m => [16, 0, 1, 2, 7].some(i => m[i] === reply)) ?? maps[0];
}

export function firstMove(state, book, reply) {
  if (!state.ply) return book.entries[key(state)][1];
  if (winner(state) || state.ply % 2) throw new Error('Expected a first-player turn');
  // 16 is the original winning reply to center. The other four squares
  // represent the remaining symmetry classes of human placements.
  const map = orientation(reply);
  const position = { ...state, board: map.map(i => state.board[i]) };
  const known = book.entries[key(position)];
  // A lost position has no winning move. The book chooses the continuation
  // with the largest remaining proof bound, giving the opponent more decisions.
  return map[known ? known[1] : search(position, book)];
}

// A human can depart from the certified second-player strategy. Search
// those positions with a deterministic budget so saved games replay exactly.
function search(root, book) {
  const moves = legal(root);
  if (moves.length === 1) return moves[0];
  // Commit only completed depths. A partially searched move can look
  // strong simply because we have not reached its refutation yet.
  let remaining = 12000, choice = moves[0], candidate;
  function score(state, depth, alpha, beta) {
    if (--remaining < 0) return 0;
    if (winner(state)) return -10000 + state.ply;
    const entry = book.entries[key(state)];
    if (entry) return entry[0] * (10000 - state.ply - entry[2]);
    if (!depth) {
      const sign = state.ply % 2 ? -1 : 1;
      return state.board.reduce((sum, v, i) =>
        sum + sign * Math.sign(v) * (8 + v * v + adjacent[i].length), 0);
    }
    let best = -Infinity;
    for (const move of legal(state)) {
      const value = -score(play(state, move).state, depth - 1, -beta, -alpha);
      if (remaining < 0) return 0;
      if (value > best) {
        best = value;
        if (state === root) candidate = move;
      }
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  }
  for (let depth = 1; depth <= 12; depth++) {
    const value = score(root, depth, -Infinity, Infinity);
    if (remaining < 0) break;
    choice = candidate;
    if (Math.abs(value) > 9000) break;
  }
  return choice;
}

// The low five bits of the signed move magnitude encode the one-based
// square. Bit 5 marks a conclusion about the human, not an AI policy.
export function lineEntry(lines, id, human) {
  const high = BigInt('0x' + id.slice(0, 16)), low = parseInt(id.slice(16), 16);
  let left = 0, right = lines.byteLength / 12;
  while (left < right) {
    const mid = Math.floor((left + right) / 2), offset = mid * 12;
    const k = lines.getBigUint64(offset);
    const difference = k === high ? lines.getUint16(offset + 8) - low : k < high ? -1 : 1;
    if (difference < 0) left = mid + 1;
    else if (difference > 0) right = mid;
    else {
      const m = lines.getInt8(offset + 10);
      if ((Math.abs(m) >> 5) === human) {
        return [Math.sign(m), (Math.abs(m) & 31) - 1, lines.getUint8(offset + 11)];
      }
      break;
    }
  }
}

export function lookup(state, book, preferred = maps[0]) {
  let best;
  for (const map of [preferred, ...maps]) {
    const id = key({ ...state, board: map.map(i => state.board[i]) });
    const line = book.lines && lineEntry(book.lines, id, state.ply % 2);
    // A shorter verified strategy tightens the bound for either winner.
    // The playing AI reads only book.entries, never the analysis indexes.
    for (const entry of [book.entries[id], book.bounds?.[id], line]) {
      if (entry && (!best || entry[2] < best.rank)) {
        best = { score: entry[0], move: map[entry[1]], rank: entry[2] };
      }
    }
  }
  return best;
}

// Compare two moves through a shared continuation. For every human
// response to A, we either win or can match every unrefuted continuation
// after some human response to B. Thus A is at least as good as B.
function dominates(a, b, book, preferred) {
  const alternatives = [];
  for (const reply of legal(b)) {
    const turn = play(b, reply).state;
    if (winner(turn)) return true;
    const targets = [];
    for (const move of legal(turn)) {
      const next = play(turn, move).state;
      if (winner(next)) { targets.push(null); break; }
      if (lookup(next, book, preferred)?.score !== 1) targets.push(key(next));
    }
    if (!targets.length) return true;
    if (!targets.includes(null)) alternatives.push(targets);
  }
  return legal(a).every(reply => {
    const turn = play(a, reply).state;
    if (winner(turn)) return false;
    if (lookup(turn, book, preferred)?.score === 1) return true;
    const available = new Set();
    for (const move of legal(turn)) {
      const next = play(turn, move).state;
      if (winner(next)) return true;
      for (const map of maps) available.add(key({ ...next, board: map.map(i => next.board[i]) }));
    }
    return alternatives.some(targets => targets.every(t => available.has(t)));
  });
}

export function distinctMoves(state) {
  const stabilizer = maps.filter(map => map.every((j, i) => state.board[i] === state.board[j]));
  return legal(state).filter(move => !stabilizer.some(map => map[move] < move));
}

// Standalone proof checker. A missing answer requires further exact search.
export function provenMove(state, book, reply) {
  if (!state.ply) return book.entries[key(state)][1];
  if (winner(state) || state.ply % 2) throw new Error('Expected a first-player turn');
  const preferred = orientation(reply);
  const known = lookup(state, book, preferred);
  if (known) return known.move;
  const choices = distinctMoves(state);
  if (choices.length === 1) return choices[0];

  // If only one option is not refuted, it is optimal even if it too
  // loses. Moves related by a symmetry of this board have equal value.
  const candidates = [];
  for (const move of choices) {
    const child = play(state, move).state;
    if (winner(child)) return move;
    const next = lookup(child, book, preferred);
    if (next?.score === -1) return move;
    if (!next) candidates.push({ move, child });
  }
  if (!candidates.length) return choices[0]; // Every move loses
  if (candidates.length === 1) return candidates[0].move;
  // Only use equal-value comparisons in the opening. Later, a proved
  // win must make progress even if the board can repeat.
  if (state.ply <= 8 && book.lines) {
    for (const a of candidates) {
      if (candidates.every(b => a === b || dominates(a.child, b.child, book, preferred))) return a.move;
    }
  }
  return null;
}
