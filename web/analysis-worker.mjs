import { analyze } from './analysis.mjs';

self.onmessage = ({ data: { state, second, provenScore } }) => {
  for (const result of analyze(state, second, provenScore)) self.postMessage(result);
  self.close();
};
