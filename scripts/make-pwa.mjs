import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const files = (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
  .map((entry) => join(entry.parentPath, entry.name).replace(/^dist\//, ''))
  .sort();
const hash = createHash('sha256');
for (const file of files) {
  hash.update(file);
  hash.update(await readFile(join('dist', file)));
}
const build = hash.digest('hex').slice(0, 16);
const template = await readFile('scripts/sw-template.js', 'utf8');
await writeFile('dist/sw.js', template
  .replace('__BUILD_ID__', JSON.stringify(build))
  .replace('__PRECACHE_FILES__', JSON.stringify(files.filter((file) => !file.endsWith('.mp3')))));
console.log('Offline build', build, 'assets', files.length);
