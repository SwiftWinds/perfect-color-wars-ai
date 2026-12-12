import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist', { recursive: true });
await cp('proofs/book.json', 'dist/book.json');
await cp('proofs/first.json', 'dist/first.json');

// The markup, styles and element bindings need to roll out together.
let html = await readFile('dist/index.html', 'utf8');
for (const asset of ['style.css', 'app.mjs']) {
  const contents = await readFile(`dist/${asset}`);
  const version = createHash('sha256').update(contents).digest('hex').slice(0, 16);
  html = html.replace(`"${asset}"`, `"${asset}?v=${version}"`);
}
await writeFile('dist/index.html', html);
console.log('Built website with the verified strategy book');
