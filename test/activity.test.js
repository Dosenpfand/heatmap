import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normType, parseGpx, parseTcx, splitGaps } from '../src/lib/activity.js';
import { gpx } from './helpers.js';

test('normType normalizes sport names', () => {
  const cases = {
    Run: 'Run',
    running: 'Run',
    'Virtual Ride': 'Ride (virtual/e)',
    cycling: 'Ride',
    9: 'Run',
    17: 'Ride (virtual/e)',
    18: 'Ride (virtual/e)',
    Walk: 'Walk',
    hiking: 'Hike',
    swimming: 'Swim',
    'Alpine Ski': 'Ski',
    'Backcountry Ski': 'Ski',
    'Nordic Ski': 'XC Ski',
    NordicSki: 'XC Ski',
    cross_country_skiing: 'XC Ski',
    kayaking: 'Kayaking',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(normType(input), expected, input);
  assert.equal(normType(undefined), 'Other');
  assert.equal(normType(''), 'Other');
});

test('parseGpx extracts type, time and points', () => {
  const a = parseGpx(
    gpx([
      [1.5, 50],
      [1.6, 50.1],
    ]),
  );
  assert.equal(a.type, 'running');
  assert.equal(a.year, 2021);
  assert.equal(a.ts, Date.UTC(2021, 4, 4, 10) / 1000);
  assert.deepEqual(a.segs[0].lon, [1.5, 1.6]);
  assert.deepEqual(a.segs[0].lat, [50, 50.1]);
});

test('parseGpx handles negative coordinates and multiple segments', () => {
  const txt =
    '<time>2020-01-01T00:00:00Z</time><trkseg><trkpt lat="-33.5" lon="-70.5"/><trkpt lat="-33.6" lon="-70.6"/></trkseg><trkseg><trkpt lat="1" lon="2"/></trkseg>';
  const a = parseGpx(txt);
  assert.equal(a.segs.length, 1, 'single-point segments are dropped');
  assert.deepEqual(a.segs[0].lat, [-33.5, -33.6]);
});

test('parseGpx tolerates missing metadata', () => {
  const a = parseGpx('<trkseg></trkseg>');
  assert.deepEqual(a, { type: undefined, year: 0, ts: 0, segs: [] });
});

test('parseGpx reads elevation and per-point time', () => {
  const txt =
    '<trkseg><trkpt lat="1" lon="2"><ele>10.5</ele><time>2020-01-01T00:00:00Z</time></trkpt>' +
    '<trkpt lat="1.001" lon="2"><ele>12</ele><time>2020-01-01T00:00:10Z</time></trkpt><trkpt lat="1.002" lon="2"/></trkseg>';
  const [seg] = parseGpx(txt).segs;
  assert.equal(seg.lat.length, 3);
  assert.deepEqual(seg.ele.slice(0, 2), [10.5, 12]);
  assert.ok(Number.isNaN(seg.ele[2]));
  assert.equal(seg.t[1] - seg.t[0], 10);
  assert.ok(Number.isNaN(seg.t[2]));
});

test('parseGpx accepts any attribute order, quoting and spacing, and drops invalid positions', () => {
  const txt = `<trkseg ><trkpt lon="2" lat="1"/><trkpt
    lat='1.1' lon='2.1'><ele>5</ele></trkpt><trkpt lat="1.2" lon="2.2" ></trkpt><trkpt lat="" lon="3"/><trkpt lat="91" lon="3"/></trkseg>`;
  const [seg] = parseGpx(txt).segs;
  assert.deepEqual(seg.lat, [1, 1.1, 1.2]);
  assert.deepEqual(seg.lon, [2, 2.1, 2.2]);
  assert.equal(seg.ele[1], 5);
});

test('parseTcx reads sport, time and points across laps', () => {
  const point = (sec, lat) =>
    `<Trackpoint><Time>2020-01-01T00:00:0${sec}Z</Time><Position><LatitudeDegrees>${lat}</LatitudeDegrees>` +
    `<LongitudeDegrees>-2</LongitudeDegrees></Position><AltitudeMeters>7.5</AltitudeMeters></Trackpoint>`;
  const a = parseTcx(
    `<Activity Sport="Biking"><Id>x</Id><Lap><Track>${point(0, 1)}<Trackpoint><Time>2020-01-01T00:00:01Z</Time></Trackpoint>` +
      `${point(2, 1.0001)}</Track></Lap><Lap><Track>${point(3, 1.0002)}</Track></Lap></Activity>`,
  );
  assert.equal(a.type, 'Biking');
  assert.equal(a.year, 2020);
  assert.equal(a.ts, Date.UTC(2020, 0, 1) / 1000);
  assert.equal(a.segs.length, 1);
  assert.deepEqual(a.segs[0].lat, [1, 1.0001, 1.0002], 'points without a position are dropped');
  assert.deepEqual(a.segs[0].lon, [-2, -2, -2]);
  assert.equal(a.segs[0].ele[0], 7.5);
  assert.equal(a.segs[0].t[1] - a.segs[0].t[0], 2);
});

test('parseGpx prefers the time of the first point over the metadata', () => {
  const doc = (time) =>
    `<metadata><time>2024-01-01T00:00:00Z</time></metadata><trkseg><trkpt lat="1" lon="2">${time}</trkpt></trkseg>`;
  assert.equal(parseGpx(doc('<time>2019-06-01T00:00:00Z</time>')).year, 2019);
  assert.equal(parseGpx(doc('')).year, 2024);
});

test('splitGaps cuts at the antimeridian', () => {
  const lon = [179.8, 179.9, -179.9, -179.8];
  const nan = lon.map(() => NaN);
  const segs = splitGaps({ lon, lat: [0, 0, 0, 0], ele: nan, t: nan });
  assert.deepEqual(
    segs.map((s) => s.lon),
    [
      [179.8, 179.9],
      [-179.9, -179.8],
    ],
  );
});
