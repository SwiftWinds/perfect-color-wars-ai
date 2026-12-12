import { exactMove } from './exact.mjs';

self.onmessage = ({ data: { state, bound, book } }) => {
  const answer = exactMove(state, bound, visits => self.postMessage({ visits }), book);
  self.postMessage({ answer });
};
