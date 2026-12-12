import { analyze } from './analysis.mjs';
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
