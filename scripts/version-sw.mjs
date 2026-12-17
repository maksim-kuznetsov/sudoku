import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const assets = (await readdir('dist/assets', { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => `/${entry.parentPath.replaceAll('\\', '/').replace(/^dist\//, '')}/${entry.name}`)
  .sort();
if (!assets.some(path => path.endsWith('.css')) || !assets.some(path => path.includes('generator.worker-'))) {
  throw new Error('Production styles or puzzle worker missing from precache');
}

const files = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', ...assets];
const path = 'dist/sw.js';
const sw = await readFile(path, 'utf8');
const hash = createHash('sha256').update(sw);
for (const file of files) {
  hash.update(file).update(await readFile(file === '/' ? 'dist/index.html' : `dist${file}`));
}

const version = hash.digest('hex').slice(0, 16);
await writeFile(path, sw.replace('__VERSION__', version).replace('/*__PRECACHE__*/[]', JSON.stringify(files)));