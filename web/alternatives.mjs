import { analyze } from './analysis.mjs';
import { analysisKey, resumeAnalysis, searchProof } from './analysis-cache.mjs';
import { legal, play, winner } from './game.mjs';

// A child is the board after the click. Its count excludes that click.
// Different moves with identical outcomes share the same proof.
export function candidates(state, second, cache) {
  const children = new Map();
  for (const move of legal(state)) {
    const child = play(state, move).state;
    if (winner(child)) continue; // Immediate wins end the game on the click.
    const id = analysisKey(child, second);
    if (!children.has(id)) children.set(id, { child, move, saved: cache.read(id) });
  }
  return children;
}

// Give every candidate its own full search window. A cutoff in the main
// search can rule out a faster mate without ruling out a slower win.
export function* alternatives(children, second, book) {
  const tables = {}, pending = [];
  for (const [id, { child, move, saved }] of children) {
    const known = resumeAnalysis(child, second, book, saved);
    if (known.mate > 0 || known.bound > 0) yield { id, move, result: known };
    if (known.mate || known.bound < 0) continue;
    const search = analyze(child, second, searchProof(child, second, known), undefined,
      { after: known.depth, tables });
    pending.push({ id, move, search, depth: known.depth ?? 0 });
  }
  // Shallowest first so one difficult candidate cannot monopolize the search.
  while (pending.length) {
    pending.sort((a, b) => a.depth - b.depth);
    const branch = pending.shift();
    const result = branch.search.next().value;
    if (!result) continue;
    yield { id: branch.id, move: branch.move, result };
    if (!result.mate) {
      branch.depth = result.depth;
      pending.push(branch);
    }
  }
}
