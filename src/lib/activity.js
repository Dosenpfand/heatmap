import FitParser from 'fit-file-parser';

/**
 * Normalizes the many sport spellings found in exports to a short display name.
 * @param {unknown} raw
 */
export function normType(raw) {
  const s = String(raw || 'other').toLowerCase();
  // numeric types used in GPX files written by Strava
  if (s === '9') return 'Run';
  if (s === '17' || s === '18') return 'Ride (virtual/e)';
  if (/run/.test(s)) return 'Run';
  if (/virtual|ebike|e-bike/.test(s) && /ride|cycl/.test(s)) return 'Ride (virtual/e)';
  if (/cycl|bik|ride/.test(s)) return 'Ride';
  if (/walk/.test(s)) return 'Walk';
  if (/hik/.test(s)) return 'Hike';
  if (/swim/.test(s)) return 'Swim';
  if (/nordic|cross.?country.?ski/.test(s)) return 'XC Ski';
  if (/ski/.test(s)) return 'Ski';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * `ele` (meters) and `t` (seconds) are NaN where unknown.
 * @typedef {{lon: number[], lat: number[], ele: number[], t: number[]}} Segment
 * @typedef {{type?: string, year: number, ts: number, segs: Segment[]}} Activity
 */

/** A recording gap longer than this (s) that also moved farther than GAP_DIST_M breaks the track. */
const GAP_S = 60;
const GAP_DIST_M = 100;

/**
 * Splits segments where the recorder was paused and resumed elsewhere, so no straight line is drawn across the gap,
 * and at the antimeridian, where it would span the whole map.
 * @param {Segment} s
 * @returns {Segment[]}
 */
export function splitGaps(s) {
  /** @type {Segment[]} */
  const out = [];
  let from = 0;
  const cut = (/** @type {number} */ to) => {
    if (to - from > 1)
      out.push({
        lon: s.lon.slice(from, to),
        lat: s.lat.slice(from, to),
        ele: s.ele.slice(from, to),
        t: s.t.slice(from, to),
      });
    from = to;
  };
  for (let i = 1; i < s.lon.length; i++) {
    const dLon = s.lon[i] - s.lon[i - 1];
    if (Math.abs(dLon) > 180) {
      cut(i);
      continue;
    }
    const dt = s.t[i] - s.t[i - 1];
    if (!(dt > GAP_S)) continue;
    const dy = (s.lat[i] - s.lat[i - 1]) * 111320;
    const dx = dLon * 111320 * Math.cos((s.lat[i] * Math.PI) / 180);
    if (Math.hypot(dx, dy) > GAP_DIST_M) cut(i);
  }
  cut(s.lon.length);
  return out;
}

/** First capture group of `re` in `txt`, or ''. */
const capture = (/** @type {string} */ txt, /** @type {RegExp} */ re) => txt.match(re)?.[1] ?? '';
/** ISO date to seconds, NaN if invalid. */
const seconds = (/** @type {string} */ iso) => Date.parse(iso) / 1000;
const yearOf = (/** @type {number} */ ts) => (ts ? new Date(ts * 1000).getUTCFullYear() : 0);

/** Appends a point unless its position is missing or invalid. */
function addPoint(
  /** @type {Segment} */ s,
  /** @type {number} */ lon,
  /** @type {number} */ lat,
  /** @type {number} */ ele,
  /** @type {number} */ t,
) {
  if (!(Math.abs(lat) < 90 && Math.abs(lon) <= 180)) return;
  s.lon.push(lon);
  s.lat.push(lat);
  s.ele.push(ele);
  s.t.push(t);
}

/**
 * @param {string} txt GPX document
 * @returns {Activity}
 */
export function parseGpx(txt) {
  const type = txt.match(/<type>([^<]*)<\/type>/)?.[1];
  // prefer the first point's time: the one in the metadata can be the export date
  const time = /<time>([^<]+)<\/time>/;
  const ts = seconds(capture(txt.slice(txt.indexOf('<trkpt')), time)) || seconds(capture(txt, time)) || 0;
  /** @type {Segment[]} */
  const segs = [];
  for (const seg of txt.split(/<trkseg\b[^>]*>/).slice(1)) {
    /** @type {Segment} */
    const s = { lon: [], lat: [], ele: [], t: [] };
    for (const [, attrs, body = ''] of seg.matchAll(/<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g)) {
      addPoint(
        s,
        parseFloat(capture(attrs, /\blon\s*=\s*["']([^"']*)/)),
        parseFloat(capture(attrs, /\blat\s*=\s*["']([^"']*)/)),
        parseFloat(capture(body, /<ele>([^<]*)<\/ele>/)),
        seconds(capture(body, /<time>([^<]*)<\/time>/)),
      );
    }
    segs.push(...splitGaps(s));
  }
  return { type, year: yearOf(ts), ts, segs };
}

/**
 * @param {string} txt TCX document
 * @returns {Activity}
 */
export function parseTcx(txt) {
  const type = txt.match(/<Activity\b[^>]*\bSport\s*=\s*["']([^"']*)/)?.[1];
  const ts = seconds(capture(txt, /<Time>([^<]+)<\/Time>/)) || 0;
  // one segment across all laps: they continue where the previous one ended
  /** @type {Segment} */
  const s = { lon: [], lat: [], ele: [], t: [] };
  for (const [, body] of txt.matchAll(/<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/g)) {
    addPoint(
      s,
      parseFloat(capture(body, /<LongitudeDegrees>([^<]*)</)),
      parseFloat(capture(body, /<LatitudeDegrees>([^<]*)</)),
      parseFloat(capture(body, /<AltitudeMeters>([^<]*)</)),
      seconds(capture(body, /<Time>([^<]*)</)),
    );
  }
  return { type, year: yearOf(ts), ts, segs: splitGaps(s) };
}

/**
 * @param {ArrayBuffer} buf FIT file
 * @returns {Promise<Activity>}
 */
export function parseFit(buf) {
  return new Promise((resolve, reject) => {
    new FitParser({ mode: 'list', speedUnit: 'm/s' }).parse(buf, (err, data) => {
      if (err || !data) return reject(new Error(String(err || 'empty FIT file')));
      /** @type {number[]} */
      const lon = [];
      /** @type {number[]} */
      const lat = [];
      /** @type {number[]} */
      const ele = [];
      /** @type {number[]} */
      const t = [];
      let ts = 0;
      for (const r of data.records ?? []) {
        if (r.position_lat == null || r.position_long == null) continue;
        lat.push(r.position_lat);
        lon.push(r.position_long);
        ele.push(r.enhanced_altitude ?? r.altitude ?? NaN);
        t.push(r.timestamp ? new Date(r.timestamp).getTime() / 1000 : NaN);
        if (!ts && r.timestamp) ts = new Date(r.timestamp).getTime() / 1000;
      }
      const sport = data.sessions?.[0]?.sport ?? data.sports?.[0]?.sport;
      const type = sport == null ? undefined : String(sport);
      resolve({ type, year: yearOf(ts), ts, segs: splitGaps({ lon, lat, ele, t }) });
    });
  });
}
