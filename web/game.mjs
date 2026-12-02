export const initial = () => ({ board: Array(25).fill(0), ply: 0 });
export function winner(state) {
  if (state.ply < 2) return 0;
  const blue = state.board.some(v => v > 0), red = state.board.some(v => v < 0);
  return !red ? 1 : !blue ? -1 : 0;
}
export function legal(state) {
  if (winner(state)) return [];
  const sign = state.ply % 2 ? -1 : 1;
  return state.board.flatMap((v, i) => (state.ply < 2 ? v === 0 : v * sign > 0) ? [i] : []);
}
export const adjacent = Array.from({ length: 25 }, (_, i) => [
  i >= 5 ? i - 5 : -1, i < 20 ? i + 5 : -1,
  i % 5 ? i - 1 : -1, i % 5 < 4 ? i + 1 : -1
].filter(j => j >= 0));
export function play(state, move) {
  if (!legal(state).includes(move)) throw new Error('Illegal move');
  const board = [...state.board], sign = state.ply % 2 ? -1 : 1, frames = [];
  if (state.ply < 2) board[move] = 3 * sign;
  else {
    board[move] += sign;
    let wave = Math.abs(board[move]) >= 4 ? [move] : [];
    while (wave.length) {
      const next = [];
      for (const i of wave) {
        for (const j of adjacent[i]) {
          board[j] = sign * (Math.abs(board[j]) + 1);
          if (Math.abs(board[j]) >= 4) next.push(j);
        }
        board[i] = 0;
      }
      frames.push({ board: [...board], burst: [...new Set(wave)] });
      if (!board.some(v => v > 0) || !board.some(v => v < 0)) break;
      wave = next;
    }
  }
  return { state: { board, ply: state.ply + 1 }, frames };
}
export function key(state) {
  const sign = state.ply % 2 ? -1 : 1;
  let value = BigInt(Math.min(state.ply, 2));
  for (const cell of state.board) value = (value << 3n) | BigInt(cell * sign + 3);
  return value.toString(16);
}
export function decode(encoded) {
  let v = BigInt('0x' + encoded), board = [];
  for (let i = 0; i < 25; i++) { board.unshift(Number(v & 7n) - 3); v >>= 3n; }
  return { board, ply: Number(v) }; // Positive is the player to move for proof verification
}
export function aiMove(state, book) {
  const entry = book.entries[key(state)];
  if (!entry || entry[0] !== 1 || !legal(state).includes(entry[1])) {
    throw new Error('This position is outside the verified winning strategy');
  }
  return entry[1];
}
