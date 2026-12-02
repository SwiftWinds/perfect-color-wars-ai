import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('web', 'dist', { recursive: true });
await cp('proofs/book.json', 'dist/book.json');

const stylesheet = await readFile('dist/style.css');
const stylesheetVersion = createHash('sha256').update(stylesheet).digest('hex').slice(0, 16);
const html = await readFile('dist/index.html', 'utf8');
await writeFile('dist/index.html', html.replace('href="style.css"', `href="style.css?v=${stylesheetVersion}"`));
console.log('Built website with the verified strategy book');
