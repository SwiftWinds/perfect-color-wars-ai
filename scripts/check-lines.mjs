import { readFileSync } from 'node:fs';
import { initial, key, legal, play, winner } from '../web/game.mjs';

// One letter per new winning node, in depth-first order. Losing nodes
// implicitly enumerate ALL legal moves in row-major order. Reconstruct
// the graph and reject a cycle before sharing any transposition.
export function compileLines(lines = JSON.parse(readFileSync(new URL('../proofs/first-lines.json', import.meta.url)))) {
  const entries = new Map();
  let positions = 0;
  for (const { start, win, move, choices } of lines) {
    const root = [...start].reduce((s, c) => play(s, c.charCodeAt(0) - 97).state, initial());
    if (typeof win !== 'boolean' || !legal(root).includes(move)) throw Error('Invalid proof root ' + start);
    const seen = new Map();
    let cursor = 0;
    function visit(state, winning) {
      if (winner(state)) {
        if (winning) throw Error('Wrong terminal result at ' + start);
        return 0;
      }
      const id = key(state);
      if (seen.has(id)) {
        const rank = seen.get(id);
        if (!rank || (rank % 2 === 1) !== winning) throw Error('Circular or inconsistent proof at ' + id);
        return rank;
      }
      seen.set(id, 0);
      const selected = winning ? choices.charCodeAt(cursor++) - 97 : null;
      if (state === root && winning && selected !== move) throw Error('Incorrect root choice at ' + start);
      let rank = 0;
      for (const m of winning ? [selected] : legal(state)) {
        rank = Math.max(rank, 1 + visit(play(state, m).state, !winning));
      }
      seen.set(id, rank);
      // For human wins we only need the conclusion at the root. For AI
      // wins retain the entire policy, including replies to human mistakes.
      if (state === root || (winning && state.ply % 2 === 0)) {
        const value = winning ? 1 : -1;
        const old = entries.get(id);
        if (old && old.value !== value) throw Error('Contradictory proofs at ' + id);
        if (!old || old.rank > rank) entries.set(id, { value, rank, move: selected ?? move, human: state.ply % 2 });
      }
      return rank;
    }
    visit(root, win);
    if (cursor !== choices.length) throw Error('Unused proof choices at ' + start);
    positions += seen.size;
  }
  // Sorted full position keys, signed one-based moves and ply bounds.
  const bytes = Buffer.alloc(entries.size * 12);
  let offset = 0;
  for (const id of [...entries.keys()].sort()) {
    if (id.length !== 20) throw Error('Expected a stable position');
    const { value, rank, move, human } = entries.get(id);
    bytes.write(id, offset, 10, 'hex');
    bytes.writeInt8(value * (move + 1 + 32 * human), offset + 10);
    bytes.writeUInt8(rank, offset + 11);
    offset += 12;
  }
  console.log(JSON.stringify({ checkedLines: lines.length, replayedPositions: positions, indexedPositions: entries.size }));
  return bytes;
}
