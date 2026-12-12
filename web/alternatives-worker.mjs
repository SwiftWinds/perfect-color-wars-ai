import { alternatives } from './alternatives.mjs';

self.onmessage = ({ data: { children, second, book } }) => {
  for (const update of alternatives(children, second, book)) self.postMessage(update);
  self.close();
};
