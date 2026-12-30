import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { acceptsGzip, resolvePath, server } from '../server.js';

let base;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  base = `http://127.0.0.1:${port}`;
});
after(() => server.close());

test('resolvePath blocks traversal and bad encodings', () => {
  assert.match(resolvePath('/../package.json'), /public\/package\.json$/); // clamped to public/
  assert.match(resolvePath('/%2e%2e/%2e%2e/package.json'), /public\/package\.json$/);
  assert.equal(resolvePath('/%zz'), null);
  assert.match(resolvePath('/'), /public\/index\.html$/);
});

test('serves index.html, 404s otherwise', async () => {
  const ok = await fetch(`${base}/`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'text/html');
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'GET' })).status, 200);
});

test('sends security headers', async () => {
  const { headers } = await fetch(`${base}/`);
  assert.match(headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
});

test('survives a file that cannot be read', async (t) => {
  t.mock.method(console, 'error', () => {});
  const mock = t.mock.method(
    fs,
    'createReadStream',
    () =>
      new Readable({
        read() {
          this.destroy(new Error('EMFILE'));
        },
      }),
  );
  syncBuiltinESMExports();
  await assert.rejects(fetch(`${base}/`).then((r) => r.text()));
  mock.mock.restore();
  syncBuiltinESMExports();
  assert.equal((await fetch(`${base}/`)).status, 200);
});

test('acceptsGzip', () => {
  for (const h of ['gzip', 'gzip, deflate, br', 'br;q=1.0, gzip;q=0.8', 'GZIP']) assert.equal(acceptsGzip(h), true, h);
  for (const h of [undefined, '', 'br', 'gzip;q=0', 'gzip;q=0.0, br', 'x-gzip']) assert.equal(acceptsGzip(h), false, h);
});

test('compresses text files on request', async () => {
  const get = (encoding) => fetch(`${base}/`, { headers: { 'accept-encoding': encoding } });
  const [zipped, plain] = await Promise.all([get('gzip'), get('identity')]);
  assert.equal(zipped.headers.get('content-encoding'), 'gzip');
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(zipped.headers.get('vary'), 'Accept-Encoding');
  assert.equal(await zipped.text(), await plain.text());
});

test('answers 304 for unchanged files', async () => {
  const etag = (await fetch(`${base}/`)).headers.get('etag');
  const get = (value) => fetch(`${base}/`, { headers: { 'if-none-match': value } });
  assert.equal((await get(etag)).status, 304);
  assert.equal((await get(`"x", ${etag}`)).status, 304);
  assert.equal((await get('"x"')).status, 200);
});
