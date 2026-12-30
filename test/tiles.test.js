import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributionFor, PRESETS, providerHost, tilesForView, tileURL } from '../src/lib/tiles.js';

test('tileURL fills placeholders and wraps x', () => {
  assert.equal(tileURL('https://{s}.t/{z}/{x}/{y}{r}.png', 2, 5, 1), 'https://c.t/2/1/1@2x.png');
  assert.equal(tileURL('{z}/{x}/{y}', 2, -1, 0), '2/3/0');
});

test('tilesForView covers the viewport', () => {
  const W = 800;
  const H = 600;
  const S = 256 * 2 ** 4;
  const list = tilesForView('{z}/{x}/{y}', 0.5, 0.5, S, W, H, false);
  assert.ok(list.length > 0);
  for (const t of list) assert.ok(t.ts > 0);
  const minX = Math.min(...list.map((t) => t.px));
  const maxX = Math.max(...list.map((t) => t.px + t.ts));
  const minY = Math.min(...list.map((t) => t.py));
  const maxY = Math.max(...list.map((t) => t.py + t.ts));
  assert.ok(minX <= 0 && maxX >= W && minY <= 0 && maxY >= H);
});

test('tilesForView clamps y to the world and sharp mode uses the native tile resolution', () => {
  const S = 256 * 2 ** 3;
  const all = tilesForView('{z}/{x}/{y}', 0.5, 0, S, 400, 400, false);
  assert.ok(all.every((t) => !t.url.includes('/-')));
  const zoom = (l) => +l[0].url.split('/')[0];
  const sharp = tilesForView('{z}/{x}/{y}', 0.5, 0.5, S, 400, 400, true);
  const soft = tilesForView('{z}/{x}/{y}', 0.5, 0.5, S, 400, 400, false);
  assert.equal(sharp[0].ts, 256);
  assert.equal(zoom(soft), zoom(sharp) + 1);
});

test('presets are well-formed', () => {
  assert.ok(PRESETS.length > 0);
  for (const p of PRESETS) {
    assert.equal(typeof p.name, 'string');
    assert.equal(typeof p.light, 'boolean');
    assert.equal(p.needsKey, p.url.includes('{key}'));
  }
});

test('providerHost identifies providers', () => {
  assert.equal(providerHost('https://{s}.basemaps.cartocdn.com/{z}/{x}/{y}.png?key={key}'), 'basemaps.cartocdn.com');
  assert.equal(providerHost('https://tiles.stadiamaps.com/{z}'), 'stadiamaps.com');
  assert.equal(providerHost('https://evilstadiamaps.com/{z}'), 'evilstadiamaps.com');
  assert.equal(providerHost('https://'), '');
});

test('attributionFor credits OpenStreetMap except for satellite imagery', () => {
  const url = (name) => PRESETS.find((p) => p.name.startsWith(name)).url;
  assert.equal(attributionFor(url('CARTO Dark')), '© CARTO | © OpenStreetMap contributors');
  assert.equal(attributionFor(url('Esri')), 'Imagery © Esri, Maxar, Earthstar Geographics');
  assert.equal(attributionFor(url('OpenStreetMap')), '© OpenStreetMap contributors');
});
