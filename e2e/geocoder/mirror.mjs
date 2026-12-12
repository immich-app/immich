import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';

createServer(async (request, response) => {
  const path = resolve('/fixture', '.' + new URL(request.url, 'http://mirror').pathname);
  try {
    if (!path.startsWith('/fixture' + sep)) {
      throw new Error('Invalid fixture path');
    }
    const file = await stat(path);
    if (!file.isFile()) {
      throw new Error('Expected a fixture file');
    }
    console.log(request.method, request.url);
    response.writeHead(200, { 'content-length': file.size });
    if (request.method === 'HEAD') {
      response.end();
    } else {
      createReadStream(path)
        .on('error', (error) => response.destroy(error))
        .pipe(response);
    }
  } catch {
    response.writeHead(404).end();
  }
}).listen(8100);
