import { ui } from './dom.js';
import { buildRecap, defaultYear, recapYears } from './lib/recap.js';
import { formatDuration } from './lib/stats.js';
import { state } from './state.js';

/** @typedef {import('./lib/recap.js').Activity} Activity */
/** @typedef {import('./lib/recap.js').SportRecap} SportRecap */
/** @typedef {import('./lib/stats.js').Stats} Stats */
/** A comparison row: label, value per year, formatter. @typedef {[string, number, number, (v: number) => string]} Row */

const EVEREST_M = 8849;
const EQUATOR_M = 40_075_000;
/** A brisk garden snail, m/s. */
const SNAIL_MS = 0.013;

/** @param {string} tag @param {string} [className] @param {...(Node | string)} children */
function el(tag, className = '', ...children) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

const num = (/** @type {number} */ v, digits = 0) => v.toLocaleString(undefined, { maximumFractionDigits: digits });
const count = (/** @type {number} */ v) => num(v);
const meters = (/** @type {number} */ v) => `${num(v)} m`;
const km = (/** @type {number} */ v) => (v > 0 && v < 1000 ? meters(v) : `${num(v / 1000, v < 100_000 ? 1 : 0)} km`);
const speed = (/** @type {number} */ v) => `${num(v * 3.6, 1)} km/h`;
/** Pace from m/s. */
const pace = (/** @type {number} */ v) => {
  const s = Math.round(1000 / v);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`;
};
const plural = (/** @type {number} */ n, /** @type {string} */ word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
const ratio = (/** @type {number} */ a, /** @type {number} */ b) => (b ? a / b : 0);
const day = (/** @type {number} */ ts) =>
  new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const about = (/** @type {Activity} */ a) => `${a.type} · ${day(a.ts)}`;

function change(/** @type {number} */ cur, /** @type {number} */ prev) {
  if (!prev) return cur ? 'new' : '–';
  const pct = Math.round((cur / prev - 1) * 100);
  return pct ? `${pct > 0 ? '▲' : '▼'} ${num(Math.abs(pct))}%` : '=';
}

/** @param {Stats} cur @param {Stats} prev @returns {Row[]} */
const baseRows = (cur, prev) => [
  ['Distance', cur.dist, prev.dist, km],
  ['Elevation gain', cur.gain, prev.gain, meters],
  ['Moving time', cur.time, prev.time, formatDuration],
  ['Activities', cur.count, prev.count, count],
  ['Active days', cur.days, prev.days, count],
];

/** @returns {Row[]} */
function sportRows(/** @type {SportRecap} */ { key, cur, prev, longest }) {
  /** @type {Row[]} */
  const rows = [
    ...baseRows(cur, prev),
    ['Average distance', ratio(cur.dist, cur.count), ratio(prev.dist, prev.count), km],
    ['Average elevation', ratio(cur.gain, cur.count), ratio(prev.gain, prev.count), meters],
    ['Average time', ratio(cur.time, cur.count), ratio(prev.time, prev.count), formatDuration],
    ['Longest', longest.cur, longest.prev, km],
  ];
  // an average speed over a mix of sports says nothing
  if (key !== 'other') {
    rows.push([
      'Average speed',
      ratio(cur.dist, cur.time),
      ratio(prev.dist, prev.time),
      key === 'running' ? pace : speed,
    ]);
  }
  return rows;
}

/** @param {number} year @param {string} caption @param {Row[]} rows */
function table(year, caption, rows) {
  const head = el('tr', '', el('th', '', caption), el('th', '', String(year)), el('th', '', String(year - 1)));
  head.append(el('th', '', 'Change'));
  const body = rows.map(([label, cur, prev, format]) =>
    el(
      'tr',
      '',
      el('th', '', label),
      el('td', 'cur', cur ? format(cur) : '–'),
      el('td', '', prev ? format(prev) : '–'),
      el('td', '', change(cur, prev)),
    ),
  );
  return el('table', '', el('thead', '', head), el('tbody', '', ...body));
}

/** Distance per month, both years side by side. */
function monthChart(/** @type {number} */ year, /** @type {SportRecap['months']} */ { cur, prev }) {
  const top = Math.max(...cur, ...prev);
  const plot = el('div', 'months');
  for (let m = 0; m < 12; m++) {
    const name = (/** @type {'long' | 'narrow'} */ month) =>
      new Date(Date.UTC(2020, m, 1)).toLocaleDateString(undefined, { month, timeZone: 'UTC' });
    const bar = (/** @type {string} */ cls, /** @type {number} */ v) => {
      const b = el('i', cls);
      b.style.height = `${ratio(v, top) * 100}%`;
      return b;
    };
    const tip = el('span', 'tip', el('b', '', name('long')), `${year}: ${km(cur[m])}`, el('br'));
    tip.append(`${year - 1}: ${km(prev[m])}`);
    const slot = el('div', 'month', el('div', 'bars', bar('prev', prev[m]), bar('cur', cur[m])), name('narrow'), tip);
    slot.tabIndex = 0;
    plot.append(slot);
  }
  const legend = el('div', 'legend', el('span', '', `Distance per month, peak ${km(top)}`));
  legend.append(el('span', 'key prev', String(year - 1)), el('span', 'key cur', String(year)));
  return el('div', '', legend, plot);
}

function sportCard(/** @type {number} */ year, /** @type {SportRecap} */ sport) {
  const card = el('section', 'card', el('h3', '', sport.name), table(year, 'Total', sportRows(sport)));
  if (sport.types.length > 1) {
    /** @type {Row[]} */
    const rows = sport.types.map((t) => [t.name, t.cur.dist, t.prev.dist, km]);
    card.append(table(year, 'Distance by type', rows));
  }
  if (sport.cur.dist || sport.prev.dist) card.append(monthChart(year, sport.months));
  return card;
}

const tile = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ note) =>
  el('div', 'tile', el('span', '', label), el('strong', '', value), el('span', '', note));

function recordTiles(/** @type {ReturnType<typeof buildRecap>} */ { records: r }) {
  const tiles = [];
  if (r.longest) tiles.push(tile('Longest activity', km(r.longest.d), about(r.longest)));
  if (r.longestTime) tiles.push(tile('Most time moving', formatDuration(r.longestTime.s), about(r.longestTime)));
  if (r.shortest) tiles.push(tile('Shortest activity', km(r.shortest.d), `${about(r.shortest)} · it still counts`));
  if (r.climb) tiles.push(tile('Biggest climb', meters(r.climb.g), about(r.climb)));
  if (r.farthest) {
    const t = tile('Farthest from home', km(r.farthest.dist), about(r.farthest.activity));
    t.title = 'As the crow flies. Home is assumed to be where most of the year’s activities start.';
    tiles.push(t);
  }
  return tiles;
}

function funTiles(/** @type {ReturnType<typeof buildRecap>} */ { total: { cur }, records: r }) {
  const tiles = [];
  if (r.loop) tiles.push(tile('Longest way to get nowhere', km(r.loop.d), `${about(r.loop)} · ended where it began`));
  if (cur.gain) tiles.push(tile('Everests climbed', num(cur.gain / EVEREST_M, 1), 'from sea level, no oxygen'));
  if (cur.dist) {
    tiles.push(tile('Around the world', `${num((cur.dist / EQUATOR_M) * 100, 1)}%`, 'of the equator'));
    const years = cur.dist / SNAIL_MS / (365.25 * 86400);
    tiles.push(tile('A snail would need', `${num(years, 1)} years`, 'for your distance, without breaks'));
  }
  if (r.streak) tiles.push(tile('Longest streak', plural(r.streak, 'day'), 'active in a row'));
  if (r.pause) tiles.push(tile('Longest couch phase', plural(r.pause, 'day'), 'without any activity'));
  if (cur.days) {
    // 2023-01-01 was a Sunday
    const date = new Date(Date.UTC(2023, 0, 1 + r.weekday));
    const name = date.toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
    tiles.push(tile('Favorite day', name, 'most active days'));
  }
  if (r.earliest) {
    const time = new Date(r.earliest.ts * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const t = tile('Earliest start', time, about(r.earliest));
    t.title = 'In the time zone of this device.';
    tiles.push(t);
  }
  return tiles;
}

function render() {
  const year = +ui.recapyear.value;
  const recap = buildRecap(state.data, year);
  const { cur, prev } = recap.total;
  const nodes = [];
  if (!cur.detailed) {
    nodes.push(
      el(
        'p',
        'hint',
        'This data was imported by an older version. Load the export again to see distance and elevation.',
      ),
    );
  }
  nodes.push(
    el(
      'p',
      'hint',
      recap.partial
        ? `${year} is still running, so ${year - 1} is only counted up to the same date. `
        : `${year} compared with all of ${year - 1}. `,
      'Only activities with GPS are included; the map filters do not apply here.',
    ),
  );
  const heroes = baseRows(cur, prev).map(([label, c, p, format]) =>
    tile(label, format(c), p ? `${change(c, p)} · ${year - 1}: ${format(p)}` : `nothing in ${year - 1}`),
  );
  nodes.push(el('div', 'tiles', ...heroes));
  nodes.push(el('div', 'cards', ...recap.sports.map((s) => sportCard(year, s))));
  nodes.push(el('h3', '', 'Records'), el('div', 'tiles', ...recordTiles(recap)));
  nodes.push(el('h3', '', 'Less serious'), el('div', 'tiles', ...funTiles(recap)));
  ui.recapbody.replaceChildren(...nodes);
}

/** Adapts the recap to newly loaded data. */
export function refreshRecap() {
  ui.recap.close();
  const years = recapYears(state.data);
  ui.recapbtn.disabled = !years.length;
  ui.recapyear.replaceChildren(...years.map((y) => new Option(String(y), String(y))));
  if (years.length) ui.recapyear.value = String(defaultYear(years));
}

export function initRecap() {
  ui.recapbtn.addEventListener('click', () => {
    render();
    ui.recap.showModal();
    ui.recapbody.scrollTop = 0;
  });
  ui.recapyear.addEventListener('change', render);
  ui.recapclose.addEventListener('click', () => ui.recap.close());
  // clicks on the backdrop target the dialog itself
  ui.recap.addEventListener('click', (e) => {
    if (e.target === ui.recap) ui.recap.close();
  });
  // keep the map's global shortcuts (Space to pan) away from the dialog's controls
  ui.recap.addEventListener('keydown', (e) => e.stopPropagation());
}
