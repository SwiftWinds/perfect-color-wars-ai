import { compileLines } from './check-lines.mjs';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist', { recursive: true });
await cp('proofs/book.json', 'dist/book.json');
await cp('proofs/first.json', 'dist/first.json');

const lines = compileLines();
await writeFile('dist/lines.bin', lines);

// Hash dependencies before their consumers so cached pages don't pair a
// new UI with an old search routine, worker or certificate.
const versions = new Map([['lines.bin', createHash('sha256').update(lines).digest('hex').slice(0, 16)]]);
for (const asset of ['style.css', 'book.json', 'first.json', 'game.mjs', 'records.mjs',
  'first.mjs', 'exact.mjs', 'worker.mjs', 'evaluation.mjs', 'timed.mjs',
  'analysis.mjs', 'analysis-worker.mjs', 'app.mjs', 'index.html']) {
  const path = 'dist/' + asset;
  let contents = await readFile(path, 'utf8');
  if (/\.(mjs|html)$/.test(asset)) {
    for (const [name, version] of versions) {
      contents = contents.replaceAll(`'./${name}'`, `'./${name}?v=${version}'`)
        .replaceAll(`"${name}"`, `"${name}?v=${version}"`);
    }
    await writeFile(path, contents);
  }
  versions.set(asset, createHash('sha256').update(contents).digest('hex').slice(0, 16));
}
console.log('Built website with the verified strategy book');
