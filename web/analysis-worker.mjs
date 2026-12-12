import { analyze } from './analysis.mjs';

self.onmessage = ({ data: { state, second, provenScore, proof = provenScore, book } }) => {
  for (const result of analyze(state, second, proof, book)) self.postMessage(result);
  self.close();
};
