/**
 * @typedef {object} TileEntry
 * @property {HTMLImageElement} img
 * @property {boolean} ok loaded successfully
 * @property {boolean} done finished loading (successfully or not)
 * @property {number} retryAt when a failed tile may be requested again (ms since epoch)
 * @property {(() => void)[]} cbs
 */

/** Far more than any view needs; the least recently used tiles are dropped beyond this. */
const MAX_TILES = 2000;
const RETRY_MS = 10_000;

/** Ordered from least to most recently used. @type {Map<string, TileEntry>} */
const cache = new Map();

/** Returns the cache entry for a tile, starting the load if needed; `onload` fires once it settles. */
export function getTile(/** @type {string} */ url, /** @type {(() => void) | undefined} */ onload) {
  let e = cache.get(url);
  if (!e || (e.done && !e.ok && Date.now() >= e.retryAt)) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    /** @type {TileEntry} */
    const entry = { img, ok: false, done: false, retryAt: 0, cbs: [] };
    e = entry;
    const settle = (/** @type {boolean} */ ok) => {
      entry.ok = ok;
      entry.done = true;
      entry.retryAt = Date.now() + RETRY_MS;
      for (const f of entry.cbs) f();
      entry.cbs = [];
    };
    img.onload = () => settle(true);
    img.onerror = () => settle(false);
    img.src = url;
  }
  cache.delete(url);
  cache.set(url, e);
  if (cache.size > MAX_TILES) cache.delete(/** @type {string} */ (cache.keys().next().value));
  if (!e.done && onload) e.cbs.push(onload);
  return e;
}

/**
 * Loads all tiles of a list.
 * @param {{url: string}[]} list
 * @param {(done: number) => void} [onProgress] called with the number of settled tiles
 * @param {AbortSignal} [signal] rejects when aborted, even if a tile request hangs
 * @returns {Promise<TileEntry[]>} entries in list order
 */
export function loadTiles(list, onProgress, signal) {
  let done = 0;
  const all = Promise.all(
    list.map(async (t) => {
      const e = await new Promise((resolve) => {
        const entry = getTile(t.url, () => resolve(entry));
        if (entry.done) resolve(entry);
      });
      done++;
      if (!signal?.aborted) onProgress?.(done);
      return /** @type {TileEntry} */ (e);
    }),
  );
  if (!signal) return all;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    all.then(resolve, reject);
  });
}

/** Status suffix telling how many tiles are missing from an export, or ''. */
export function missingTiles(/** @type {TileEntry[]} */ entries) {
  const n = entries.filter((e) => !e.ok).length;
  return n ? ` (${n} of ${entries.length} map tiles failed to load)` : '';
}

/**
 * Draws loaded tiles; `overlap` px are added to each tile to hide seams.
 * @param {CanvasRenderingContext2D} g
 * @param {{px: number, py: number, ts: number}[]} list
 * @param {TileEntry[]} entries entries in list order
 * @param {number} overlap
 */
export function drawTiles(g, list, entries, overlap) {
  list.forEach((t, i) => {
    if (entries[i].ok) g.drawImage(entries[i].img, t.px, t.py, t.ts + overlap, t.ts + overlap);
  });
}
