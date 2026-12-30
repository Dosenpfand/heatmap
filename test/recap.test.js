import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeDataset } from '../src/lib/dataset.js';
import { buildRecap, defaultYear, recapYears } from '../src/lib/recap.js';
import { loadTracks } from '../src/lib/tracks.js';

/** acts: [type, ISO time, distance, gain, time, [[lon, lat], ...] per segment] */
function dataOf(acts) {
  const types = [...new Set(acts.map((a) => a[0]))];
  const pts = [];
  const tracks = [];
  for (const [type, iso, d, g, s, ...segs] of acts) {
    segs.forEach((seg, i) => {
      const ts = Date.parse(iso) / 1000;
      const totals = i ? [0, 0, 0, 0] : [d, g, s, 1];
      const y = new Date(iso).getUTCFullYear();
      tracks.push([types.indexOf(type), y, pts.length / 2, seg.length, 0, 0, 0, 0, ts, ...totals]);
      for (const [lon, lat] of seg) pts.push(lon * 1e6, lat * 1e6);
    });
  }
  return loadTracks(encodeDataset({ types, tracks }, pts));
}

const HOME = [16, 48];
const loop = [HOME, [16.1, 48], HOME];
const data = dataOf([
  ['Ride', '2024-03-01T10:00:00Z', 40000, 400, 7200, loop],
  ['Ride', '2024-12-20T10:00:00Z', 60000, 100, 7200, loop],
  ['Ride', '2025-03-01T10:00:00Z', 50000, 500, 7200, loop],
  ['Ride (virtual/e)', '2025-03-02T10:00:00Z', 30000, 300, 3600, loop],
  ['Run', '2025-03-03T10:00:00Z', 200, 0, 60, [HOME, [16.001, 48]]],
  // two segments, ends one degree of latitude north of home
  ['XC Ski', '2025-03-10T10:00:00Z', 90000, 200, 9000, [HOME, [16, 48.5]], [[16, 48.6], [16, 49]]], // prettier-ignore
  ['Ski', '2025-03-10T15:00:00Z', 20000, 50, 3000, loop],
]);
const later = new Date(2026, 5, 1);

test('buildRecap compares sports with the previous year', () => {
  const r = buildRecap(data, 2025, later);
  assert.equal(r.partial, false);
  assert.deepEqual(
    r.sports.map((s) => s.name),
    ['Cycling', 'Running', 'Cross-country skiing', 'Other sports'],
  );
  const [cycling] = r.sports;
  assert.equal(cycling.cur.dist, 80000);
  assert.equal(cycling.prev.dist, 100000);
  assert.equal(cycling.cur.days, 2);
  assert.deepEqual(cycling.longest, { cur: 50000, prev: 60000 });
  assert.equal(cycling.months.cur[2], 80000);
  assert.equal(cycling.months.prev[11], 60000);
  assert.equal(r.total.cur.count, 5);
});

test('buildRecap counts the previous year only up to the same date while a year is running', () => {
  const r = buildRecap(data, 2025, new Date(2025, 11, 19));
  assert.equal(r.partial, true);
  assert.equal(r.total.prev.dist, 40000);
  assert.equal(buildRecap(data, 2025, new Date(2025, 11, 20)).total.prev.dist, 100000, 'includes the day itself');
});

test('buildRecap finds the records', () => {
  const { records: r } = buildRecap(data, 2025, later);
  assert.equal(r.longest?.type, 'XC Ski');
  assert.equal(r.shortest?.d, 200);
  assert.equal(r.climb?.g, 500);
  assert.equal(r.loop?.d, 50000, 'the longer ski tour is no round trip');
  assert.equal(r.farthest?.activity.type, 'XC Ski');
  assert.ok(Math.abs((r.farthest?.dist ?? 0) - 111195) < 50, `dist ${r.farthest?.dist}`);
  assert.equal(r.streak, 3);
  assert.equal(r.pause, 6);
});

test('buildRecap copes with a year without activities', () => {
  const r = buildRecap(data, 2030, later);
  assert.deepEqual([r.sports.length, r.total.cur.count, r.records.streak], [0, 0, 0]);
});

test('defaultYear prefers the finished year in January', () => {
  const years = recapYears(data);
  assert.deepEqual(years, [2025, 2024]);
  assert.equal(defaultYear(years, new Date(2025, 0, 5)), 2024);
  assert.equal(defaultYear(years, new Date(2025, 11, 30)), 2025);
});
