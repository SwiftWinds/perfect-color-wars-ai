import { adjacent, legal, play, winner } from './game.mjs';
import { distinctMoves, lookup } from './first.mjs';

// Signed share of board strength for the first seat, not a win probability.
// Each tile gives a move. Charged tiles and bursts with more neighbors
// offer more ways to capture territory.
function balance({ board }) {
  let difference = 0, total = 0;
  for (let i = 0; i < board.length; i++) {
    const dots = board[i];
    if (!dots) continue;
    const weight = 8 + dots * dots + adjacent[i].length;
    difference += Math.sign(dots) * weight;
    total += weight;
  }
  return total ? difference / total : 0;
}

export function evaluatePosition(state, book, second) {
  const human = second ? -1 : 1;
  const end = winner(state);
  if (end) return end === human
    ? { percent: 100, label: 'You won' }
    : { percent: 0, label: 'AI won' };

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

  const lead = state.ply < 2 ? 0 : human * balance(state);
  if (Math.abs(lead) < 0.05) return { percent: 50, label: 'Even · estimate' };
  const label = lead > 0 ? 'You lead' : 'AI leads';
  return { percent: Math.round(50 + 40 * lead), label: label + ' · estimate' };
}

// Fast mode only. Compare each move against the human's strongest reply.
// Terminal scores outrank proofs, which outrank every material estimate.
export function fallbackMove(state, book) {
  if (winner(state) || state.ply % 2) throw new Error('Expected a first-player turn');
  const known = book && lookup(state, book);
  if (!state.ply) return known?.move ?? 12;
  const choices = distinctMoves(state).map(move => ({ move, child: play(state, move).state }));
  const finish = choices.find(({ child }) => winner(child));
  if (finish) return finish.move;
  if (known?.score === 1) return known.move;

  let best = -Infinity, choice;
  for (const { move, child } of choices) {
    const next = book && lookup(child, book);
    if (next?.score === -1) return move;
    let worst = next ? -2 : Infinity;
    for (const reply of legal(child)) {
      const after = play(child, reply).state;
      if (winner(after)) { worst = -3; break; }
      const proof = book && lookup(after, book);
      worst = Math.min(worst, proof ? 2 * proof.score : balance(after));
      if (worst <= best) break;
    }
    if (worst > best) { best = worst; choice = move; }
  }
  return choice;
}
