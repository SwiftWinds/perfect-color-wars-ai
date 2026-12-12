import { analyze } from './analysis.mjs';

self.onmessage = ({ data: { state, second } }) => {
  for (const result of analyze(state, second)) self.postMessage(result);
  self.close();
};
