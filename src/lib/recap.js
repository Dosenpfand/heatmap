import { haversine, unmercX, unmercY } from './geo.js';
import { sumStats } from './stats.js';

/** @typedef {import('./tracks.js').Track} Track */
/** @typedef {import('./tracks.js').TrackData} TrackData */
/** @typedef {import('./stats.js').Stats} Stats */

/**
 * One activity: its first track (which carries the totals) and all of its tracks.
 * @typedef {{type: string, d: number, g: number, s: number, ts: number, year: number, tracks: Track[]}} Activity
 * @typedef {{cur: Stats, prev: Stats}} Comparison
 * @typedef {{key: string, name: string, cur: Stats, prev: Stats, longest: {cur: number, prev: number},
 *   months: {cur: number[], prev: number[]}, types: {name: string, cur: Stats, prev: Stats}[]}} SportRecap
 * @typedef {{longest?: Activity, longestTime?: Activity, shortest?: Activity, climb?: Activity,
 *   farthest?: {activity: Activity, dist: number}, loop?: Activity, earliest?: Activity,
 *   streak: number, pause: number, weekday: number}} Records
 */

/** Sports with their own section, by normalized type (see normType); everything else is "Other sports". */
const SPORTS = [
  { key: 'cycling', name: 'Cycling', types: ['Ride', 'Ride (virtual/e)'] },
  { key: 'running', name: 'Running', types: ['Run'] },
  { key: 'hiking', name: 'Hiking', types: ['Hike'] },
  { key: 'xcski', name: 'Cross-country skiing', types: ['XC Ski'] },
];
const DAY_S = 86400;
/** Start and finish closer than this (m) count as a round trip. */
const LOOP_M = 200;

/** Groups tracks (segments) back into activities; follow-up segments have `n` = 0. */
export function toActivities(/** @type {TrackData} */ { tracks, types }) {
  /** @type {Activity[]} */
  const out = [];
  for (const t of tracks) {
    if (t.n) out.push({ type: types[t.t], d: t.d, g: t.g, s: t.s, ts: t.ts, year: t.y, tracks: [t] });
    else out.at(-1)?.tracks.push(t);
  }
  return out;
}

const sum = (/** @type {Activity[]} */ list) => sumStats(list.map((a) => a.tracks[0]));

/** @param {Activity[]} list @param {(a: Activity) => number} value @returns {Activity | undefined} */
const best = (list, value) =>
  list.reduce(
    (/** @type {Activity | undefined} */ m, a) => (value(a) > 0 && (!m || value(a) > value(m)) ? a : m),
    undefined,
  );

function byMonth(/** @type {Activity[]} */ list) {
  const out = Array(12).fill(0);
  for (const a of list) out[new Date(a.ts * 1000).getUTCMonth()] += a.d;
  return out;
}

/** @returns {{lon: number, lat: number}} */
const pointAt = (/** @type {TrackData} */ { xs, ys }, /** @type {number} */ i) => ({
  lon: unmercX(xs[i]),
  lat: unmercY(ys[i]),
});

/** "Home" is where most activities start: the center of the starts in the busiest ~1 km grid cell. */
export function findHome(/** @type {TrackData} */ data, /** @type {Activity[]} */ list) {
  /** @type {Map<string, {lon: number, lat: number}[]>} */
  const cells = new Map();
  for (const a of list) {
    const p = pointAt(data, a.tracks[0].o);
    const key = `${Math.round(p.lon * 100)},${Math.round(p.lat * 100)}`;
    const cell = cells.get(key);
    if (cell) cell.push(p);
    else cells.set(key, [p]);
  }
  const top = [...cells.values()].sort((a, b) => b.length - a.length)[0];
  if (!top) return null;
  const mean = (/** @type {number[]} */ v) => v.reduce((s, x) => s + x, 0) / v.length;
  return { lon: mean(top.map((p) => p.lon)), lat: mean(top.map((p) => p.lat)) };
}

/** The point farthest from home (great circle) that any activity reached. */
function findFarthest(/** @type {TrackData} */ data, /** @type {Activity[]} */ list) {
  const home = findHome(data, list);
  if (!home) return undefined;
  /** @type {{activity: Activity, dist: number} | undefined} */
  let far;
  for (const activity of list) {
    for (const t of activity.tracks) {
      for (let i = t.o; i < t.o + t.c; i++) {
        const p = pointAt(data, i);
        const dist = haversine(home.lon, home.lat, p.lon, p.lat);
        if (dist > (far?.dist ?? 0)) far = { activity, dist };
      }
    }
  }
  return far;
}

function isLoop(/** @type {TrackData} */ data, /** @type {Activity} */ a) {
  const last = a.tracks[a.tracks.length - 1];
  const p = pointAt(data, a.tracks[0].o);
  const q = pointAt(data, last.o + last.c - 1);
  return haversine(p.lon, p.lat, q.lon, q.lat) <= LOOP_M;
}

/** Minutes since midnight in the viewer's time zone. */
const minuteOfDay = (/** @type {Activity} */ a) => {
  const d = new Date(a.ts * 1000);
  return d.getHours() * 60 + d.getMinutes();
};

/** @returns {Records} */
function findRecords(/** @type {TrackData} */ data, /** @type {Activity[]} */ list) {
  const days = [...new Set(list.map((a) => Math.floor(a.ts / DAY_S)))].sort((a, b) => a - b);
  let streak = days.length ? 1 : 0;
  let run = 1;
  let pause = 0;
  for (let i = 1; i < days.length; i++) {
    const gap = days[i] - days[i - 1];
    run = gap === 1 ? run + 1 : 1;
    streak = Math.max(streak, run);
    pause = Math.max(pause, gap - 1);
  }
  const weekdays = Array(7).fill(0);
  for (const d of days) weekdays[new Date(d * DAY_S * 1000).getUTCDay()]++;
  return {
    longest: best(list, (a) => a.d),
    longestTime: best(list, (a) => a.s),
    shortest: best(list, (a) => (a.d > 0 ? 1 / a.d : 0)),
    climb: best(list, (a) => a.g),
    farthest: findFarthest(data, list),
    loop: best(list, (a) => (isLoop(data, a) ? a.d : 0)),
    earliest: best(list, (a) => 1440 - minuteOfDay(a)),
    streak,
    pause,
    weekday: weekdays.indexOf(Math.max(...weekdays)),
  };
}

/** Years with dated activities, newest first. */
export const recapYears = (/** @type {TrackData} */ data) =>
  [...new Set(data.tracks.map((t) => t.y))].filter((y) => y > 0).sort((a, b) => b - a);

/** The year to show first: the newest, but in January still the one that just ended. */
export function defaultYear(/** @type {number[]} */ years, now = new Date()) {
  const [newest, before] = years;
  return newest === now.getFullYear() && now.getMonth() === 0 && before === newest - 1 ? before : newest;
}

/**
 * Compares a year with the one before. While the year is still running, the previous year is only
 * counted up to the same date (`partial`), so that the comparison is fair.
 * @param {TrackData} data
 * @param {number} year
 * @param {Date} [now]
 */
export function buildRecap(data, year, now = new Date()) {
  const all = toActivities(data);
  const partial = year === now.getFullYear();
  const end = partial ? Date.UTC(year - 1, now.getMonth(), now.getDate() + 1) / 1000 : Infinity;
  const cur = all.filter((a) => a.year === year);
  const prev = all.filter((a) => a.year === year - 1 && a.ts < end);

  const known = new Set(SPORTS.flatMap((s) => s.types));
  const groups = [
    ...SPORTS.map((s) => ({ ...s, has: (/** @type {Activity} */ a) => s.types.includes(a.type) })),
    { key: 'other', name: 'Other sports', has: (/** @type {Activity} */ a) => !known.has(a.type) },
  ];
  /** @type {SportRecap[]} */
  const sports = [];
  for (const { key, name, has } of groups) {
    const c = cur.filter(has);
    const p = prev.filter(has);
    if (!c.length && !p.length) continue;
    const types = [...new Set([...c, ...p].map((a) => a.type))]
      .map((t) => ({
        name: t,
        cur: sum(c.filter((a) => a.type === t)),
        prev: sum(p.filter((a) => a.type === t)),
      }))
      .sort((a, b) => b.cur.count - a.cur.count || b.prev.count - a.prev.count);
    sports.push({
      key,
      name,
      cur: sum(c),
      prev: sum(p),
      longest: { cur: best(c, (a) => a.d)?.d ?? 0, prev: best(p, (a) => a.d)?.d ?? 0 },
      months: { cur: byMonth(c), prev: byMonth(p) },
      types,
    });
  }
  return { year, partial, total: { cur: sum(cur), prev: sum(prev) }, sports, records: findRecords(data, cur) };
}
