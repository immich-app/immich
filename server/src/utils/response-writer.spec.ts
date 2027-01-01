import compression from 'compression';
import express from 'express';
import { BrotliCompress, Gzip } from 'node:zlib';
import request from 'supertest';
import { ResponseWriter } from 'src/utils/response-writer.js';

describe(ResponseWriter.name, () => {
  it.each([
    ['gzip', Gzip],
    ['br', BrotliCompress],
  ] as const)('reuses one drain listener when streaming a %s response', async (encoding, CompressionStream) => {
    using listeners = vi.spyOn(CompressionStream.prototype, 'on');
    const app = express();
    const chunk = 'a'.repeat(128 * 1024);
    const writes = 16;
    let backpressuredWrites = 0;

    app.use(compression());
    app.get('/', async (_request, response) => {
      using responseWrite = vi.spyOn(response, 'write');
      using writer = new ResponseWriter(response);
      response.type('text');
      for (let i = 0; i < writes; i++) {
        await writer.write(chunk);
      }

      backpressuredWrites = responseWrite.mock.results.filter(
        (result) => result.type === 'return' && result.value === false,
      ).length;
      writer.end();
    });

    const result = await request(app).get('/').set('Accept-Encoding', encoding).expect(200);
    expect(result.headers['content-encoding']).toBe(encoding);
    expect(result.text).toBe(chunk.repeat(writes));
    expect(backpressuredWrites).toBe(writes);
    expect(listeners.mock.calls.filter(([event]) => event === 'drain')).toHaveLength(1);
  });
});
