import { analysisKey } from './analysis-cache.mjs';
import { analyze, analyzeReply } from './analysis.mjs';
import { mergeAnalysis } from './evaluation.mjs';

// Keep both transposition tables across turns. The page requests one
// completed depth at a time so a cancelled search cannot keep deepening.
const tables = {}, lines = new Map();
let search;
function remember(id, result) {
  if (lines.size >= 2048 && !lines.has(id)) lines.delete(lines.keys().next().value);
  lines.set(id, mergeAnalysis(lines.get(id), result, id.startsWith('human/')));
}

self.onmessage = ({ data }) => {
  // Small batches share the evaluator's tables without replacing the
  // suspended search for the human's current position.
  if (data.replies) {
    for (const state of data.replies) {
      const result = analyzeReply(state, data.depth, tables);
      if (result) remember(analysisKey(state, true), result);
    }
    self.postMessage({ lines });
    lines.clear();
    return;
  }
  if (data.state) {
    const { state, second, proof = data.provenScore, book, after } = data;
    // An already open page may still use the original streaming protocol.
    if (!data.incremental) {
      for (const result of analyze(state, second, proof, book)) self.postMessage(result);
      self.close();
      return;
    }
    search = analyze(state, second, proof, book, { after, remember, tables });
  }
  const result = search.next().value;
  self.postMessage({ result, lines });
  lines.clear();
  if (result.mate) search = undefined;
};
