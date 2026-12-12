import { analyzeReply } from './analysis.mjs';
import { exactMove } from './exact.mjs';

self.onmessage = ({ data: { state, limit, book } }) => {
  // First try to prove a short mate in either direction. Ignore every
  // estimate and incomplete depth. The exact search has no deadline.
  const tables = {};
  for (let depth = 1; depth <= 12; depth++) {
    const result = analyzeReply(state, depth, tables);
    if (!result) break;
    if (result.mate) {
      const { mate, move } = result;
      self.postMessage({ answer: { move, rank: mate < 0 ? -2 * mate - 1 : 0, mate } });
      return;
    }
  }
  const answer = exactMove(state, limit, visits => self.postMessage({ visits }), book);
  self.postMessage({ answer });
};
