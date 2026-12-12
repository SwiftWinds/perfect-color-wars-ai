import { winningLines } from './analysis-cache.mjs';
import { analyzeReply } from './analysis.mjs';
import { exactMove } from './exact.mjs';

self.onmessage = ({ data: { state, limit, book } }) => {
  // First try to prove a short mate in either direction. Ignore every
  // estimate and incomplete depth. The exact search has no deadline.
  const tables = {};
  const { lines, remember, onPlan } = winningLines();
  for (let depth = 1; depth <= 12; depth++) {
    const result = analyzeReply(state, depth, tables, undefined, remember);
    if (!result) break;
    if (result.mate) {
      const { mate, move } = result;
      self.postMessage({ answer: { move, rank: mate < 0 ? -2 * mate - 1 : 0, mate }, lines });
      return;
    }
  }
  lines.clear();
  const answer = exactMove(state, limit, visits => self.postMessage({ visits }), book, onPlan);
  self.postMessage({ answer, lines });
};
