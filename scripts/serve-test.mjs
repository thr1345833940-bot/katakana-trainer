import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const root = resolve('dist');
const scope = '/katakana-trainer/';
const types = {
  html: 'text/html', js: 'text/javascript', json: 'application/json', css: 'text/css',
  png: 'image/png', mp3: 'audio/mpeg', webmanifest: 'application/manifest+json',
};
createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost:4173').pathname;
    if (pathname === '/sibling/') {
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end('Unrelated project');
      return;
    }
    if (!pathname.startsWith(scope)) throw new Error('Unknown path');
    const filename = decodeURIComponent(pathname.slice(scope.length)) || 'index.html';
    const path = resolve(root, filename);
    if (!path.startsWith(root + sep)) throw new Error('Unknown path');
    const data = await readFile(path);
    const headers = { 'Content-Type': types[filename.split('.').at(-1)] || 'application/octet-stream' };
    if (filename.endsWith('.mp3')) {
      headers['Accept-Ranges'] = 'bytes';
      const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(range[2] ? Number(range[2]) : data.length - 1, data.length - 1);
        if (start > end) {
          response.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end();
          return;
        }
        response.writeHead(206, { ...headers, 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length,
          'Content-Length': end - start + 1 }).end(data.subarray(start, end + 1));
        return;
      }
    }
    response.writeHead(200, { ...headers, 'Content-Length': data.length }).end(data);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(4173, () => console.log('Preview on http://localhost:4173/katakana-trainer/'));
