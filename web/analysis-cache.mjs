import { pack, step } from './exact.mjs';
import { mergeAnalysis, openingMate, openingMove, positionProof, signedBound } from './evaluation.mjs';
import { key, legal, play, winner } from './game.mjs';

// The packed board is relative to the side to move. Scores are relative to
// the human, so also distinguish whose turn it is. Placements have other rules.
export function packedKey({ own, lo, hi }, humanTurn) {
  return [humanTurn ? 'human' : 'ai', own, lo, hi].join('/');
}

export function analysisKey(state, second) {
  const humanTurn = state.ply % 2 === Number(second);
  return state.ply < 2 ? (humanTurn ? 'human/' : 'ai/') + key(state) : packedKey(pack(state), humanTurn);
}

// Each worker sends the shortest proven AI attack per board. Never trim
// this strategy to the size of the speculative analysis cache.
export function winningLines() {
  const lines = new Map();
  function remember(id, result) {
    const turns = result.mate ?? result.bound;
    if (!(turns < 0) || !id.startsWith('ai/')) return;
    const old = lines.get(id);
    if (!old || turns > (old.mate ?? old.bound)) lines.set(id, result);
  }
  function onPlan(position, move, rank) {
    remember(packedKey(position, false), { move, bound: -Math.ceil(rank / 2) });
  }
  return { lines, remember, onPlan };
}

// Keep results for boards actually played separate from speculative lines.
// A wide search must not displace the game history needed for Undo.
export function analysisCache() {
  const played = new Map(), lines = new Map(), wins = new Map();
  const playedLimit = 512, lineLimit = 8192;
  let changed = false;
  function save(map, limit, id, result) {
    map.delete(id);
    map.set(id, result);
    if (map.size > limit) map.delete(map.keys().next().value);
  }
  function read(id) {
    const human = id.startsWith('human/');
    return mergeAnalysis(mergeAnalysis(played.get(id), lines.get(id), human), wins.get(id), human);
  }
  return {
    read,
    // Persist only recent results. The large scratch tables stay in the worker.
    restore(text, version) {
      try {
        const saved = JSON.parse(text);
        if (saved?.version !== version) return;
        for (const [map, entries] of [[played, saved.played], [lines, saved.lines], [wins, saved.wins ?? []]]) {
          for (const [id, result] of entries.slice(-playedLimit)) {
            if (validResult(id, result)) map.set(id, result);
          }
        }
      } catch { /* Ignore corrupt or unavailable browser storage. */ }
    },
    snapshot(version) {
      if (!changed) return;
      changed = false;
      return JSON.stringify({ version, played: [...played], wins: [...wins], lines: [...lines].slice(-playedLimit) });
    },
    record(id, result) {
      const best = mergeAnalysis(read(id), result, id.startsWith('human/'));
      changed = true;
      save(played, playedLimit, id, best);
      lines.delete(id);
      return best;
    },
    // Protect proven alternatives from eviction by speculative analysis.
    // Keying by the resulting AI turn also handles transpositions and Undo.
    rememberWin(id, result) {
      if (!id.startsWith('ai/') || !((result.mate ?? result.bound) > 0)) return;
      changed = true;
      save(wins, playedLimit, id, mergeAnalysis(read(id), result, false));
    },
    remember(id, result) {
      changed = true;
      save(lines, lineLimit, id, mergeAnalysis(lines.get(id), result, id.startsWith('human/')));
    }
  };
}

function validResult(id, result) {
  if (typeof id !== 'string' || !result) return false;
  const { depth, estimate, mate, bound, move } = result;
  if (depth != null && (!Number.isInteger(depth) || depth < 1 || depth > 512)) return false;
  if (estimate != null && (!Number.isFinite(estimate) || Math.abs(estimate) > 1)) return false;
  if (move != null && (!Number.isInteger(move) || move < 0 || move >= 25)) return false;
  if (mate != null && (move == null || bound != null)) return false;
  const turns = mate ?? bound;
  if (turns == null) return estimate != null && depth != null && move != null;
  return Number.isInteger(turns) && turns !== 0 && Math.abs(turns) <= 256;
}

// A winning strategy covers every defense, but only its certified attack.
// Count the winner's moves, and never assume a reply delayed optimally.
export function continuation(state, second, analysis, move) {
  const turns = analysis?.mate ?? analysis?.bound;
  if (!turns) return;
  const attacking = (state.ply % 2 === Number(second)) === (turns > 0);
  if (!attacking) return { bound: turns };
  if (analysis.move === move && Math.abs(turns) > 1) {
    return { bound: turns - Math.sign(turns) };
  }
}

// A player may pick a different, equally fast attack. During the other
// side's animation, check every defense for an immediate winning burst.
// This costs at most one pass over the defender's tiles and charged replies.
function losesNextTurn(state) {
  const root = pack(state);
  for (let moves = root.own; moves; moves &= moves - 1) {
    const child = step(root, 31 - Math.clz32(moves & -moves));
    let bursts = child.own & child.lo & child.hi;
    while (bursts && step(child, 31 - Math.clz32(bursts & -bursts)).own) bursts &= bursts - 1;
    if (!bursts) return false;
  }
  return true;
}

export function resumeAnalysis(state, second, book, saved) {
  if (winner(state)) return {};
  const mate = openingMate(state, second);
  if (mate) return { mate, move: openingMove(state) };
  if (saved?.mate) return saved;
  if (state.ply >= 2 && state.ply % 2 !== Number(second) && losesNextTurn(state)) {
    // Every defense loses on the next turn. Keep the usual tie-break.
    return { mate: 1, move: legal(state)[0] };
  }
  const proof = positionProof(state, book);
  const bound = signedBound(state, second, proof);
  const best = mergeAnalysis(saved, { bound, move: proof?.move }, state.ply % 2 === Number(second));
  if (Math.abs(best.bound) === 1 && best.move != null) return { mate: best.bound, move: best.move };
  return best;
}

// Rebuild the searcher's ply count from the tightest known guarantee.
export function searchProof(state, second, { bound, move }) {
  if (!bound || state.ply < 2) return;
  const score = state.ply % 2 === Number(second) ? Math.sign(bound) : -Math.sign(bound);
  return { score, move, rank: 2 * Math.abs(bound) - Number(score === 1) };
}

// Prepare replies to every plausible choice, one completed horizon at a
// time. Re-read the cache each round because the main search can fill in
// a branch. A branch that hit the work limit stays at its last full depth.
export function* replyBatches(state, cache) {
  const replies = new Map();
  for (const move of legal(state)) {
    const child = play(state, move).state;
    if (legal(child).length > 1) replies.set(analysisKey(child, true), child);
  }
  for (let depth = 1; depth <= 12; depth++) {
    const batch = [];
    for (const [id, child] of replies) {
      const saved = cache.read(id);
      if (saved?.mate || (saved?.depth ?? 0) !== depth - 1) continue;
      batch.push(child);
      if (batch.length === 3) yield { replies: batch.splice(0), depth };
    }
    if (batch.length) yield { replies: batch, depth };
  }
}
