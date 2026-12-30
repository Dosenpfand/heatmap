// Static file server only. All processing happens in the visitor's browser; no data is ever sent here.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
/** @type {Record<string, string>} */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// Tiles may come from any host (custom URLs); everything else is served from here.
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: http: https:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * Maps a request URL to a file inside public/, or null if it escapes it.
 * @param {string} urlPath
 * @returns {string | null}
 */
export function resolvePath(urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const file = join(PUBLIC_DIR, normalize(p === '/' ? '/index.html' : p));
  return file.startsWith(PUBLIC_DIR) ? file : null;
}

/** Whether an Accept-Encoding header lists gzip without refusing it (`q=0`). */
export const acceptsGzip = (/** @type {string} */ header = '') =>
  /(?:^|,)\s*gzip\s*(?:,|$|;\s*q=(?!0(?:\.0*)?\s*(?:,|$)))/i.test(header);

export const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.url?.split('?')[0] === '/config.json') {
    // Optional default basemap API key, public to every visitor. The client uses it when its key field is empty,
    // and only for tiles of `defaultKeyHost`.
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify({
        defaultKey: process.env.DEFAULT_API_KEY ?? '',
        defaultKeyHost: process.env.DEFAULT_API_KEY_HOST || 'basemaps.cartocdn.com',
      }),
    );
    return;
  }
  const file = resolvePath(req.url ?? '/');
  const info = file && (await stat(file).catch(() => null));
  if (!info || !info.isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.setHeader('Cache-Control', 'no-cache'); // always revalidate
  res.setHeader('Vary', 'Accept-Encoding');
  // weak, as it is shared by the plain and the compressed response
  const etag = `W/"${info.size}-${info.mtimeMs}"`;
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match']?.split(/\s*,\s*/).includes(etag)) {
    res.writeHead(304).end();
    return;
  }
  const type = MIME[extname(file)];
  // only the known (text) types are worth compressing
  const gzip = type && acceptsGzip(req.headers['accept-encoding']);
  res.writeHead(200, {
    'Content-Type': type ?? 'application/octet-stream',
    ...(gzip && { 'Content-Encoding': 'gzip' }),
  });
  try {
    const body = createReadStream(file);
    await (gzip ? pipeline(body, createGzip(), res) : pipeline(body, res));
  } catch (err) {
    // pipeline has already destroyed both streams; visitors aborting a download is normal
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(err);
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '127.0.0.1';
  // as PID 1 in a container, node would otherwise ignore these
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit());
  server.listen(port, host, () => console.log(`http://${host}:${port}`));
}
