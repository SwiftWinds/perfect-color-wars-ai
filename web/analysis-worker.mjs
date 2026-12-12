import { analysisKey, winningLines } from './analysis-cache.mjs';
import { analyze, analyzeReply } from './analysis.mjs';
import { mergeAnalysis } from './evaluation.mjs';

// Keep both transposition tables across turns. The page requests one
// completed depth at a time so a cancelled search cannot keep deepening.
const tables = {}, lines = new Map();
const { lines: policy, remember: saveReply, onPlan } = winningLines();
let search;
function send(result) {
  self.postMessage({ result, lines, policy });
  lines.clear();
  policy.clear();
}
function remember(id, result) {
  if (lines.size >= 2048 && !lines.has(id)) lines.delete(lines.keys().next().value);
  lines.set(id, mergeAnalysis(lines.get(id), result, id.startsWith('human/')));
}

self.onmessage = ({ data }) => {
  // Small batches share the evaluator's tables without replacing the
  // suspended search for the human's current position.
  if (data.replies) {
    for (const state of data.replies) {
      const result = analyzeReply(state, data.depth, tables, undefined, data.perfect ? saveReply : undefined);
      if (result) remember(analysisKey(state, true), result);
    }
    send();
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
    search = analyze(state, second, proof, book, {
      after, remember, tables, onPlan: data.perfect ? onPlan : undefined
    });
  }
  const result = search.next().value;
  send(result);
  if (result.mate) search = undefined;
};
