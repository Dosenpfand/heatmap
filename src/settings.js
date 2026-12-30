import { ui } from './dom.js';
import { exportSize as calcExportSize } from './lib/selection.js';
import { providerHost } from './lib/tiles.js';
import { scaleOf, state } from './state.js';

/** @typedef {import('./heat.js').HeatOptions} HeatOptions */

export const BG = { dark: '#0b0d12', light: '#efece4' };

export const isLight = () => ui.tlight.checked;
/** Title, subtitle and theme of an export. @returns {{title: string, sub: string, light: boolean}} */
export const exportCaption = () => ({
  title: ui.title.value.trim(),
  sub: ui.subtitle.value.trim(),
  light: isLight(),
});
export const background = () => (isLight() ? BG.light : BG.dark);

/** Server-provided default API key; not shown in the UI. Overridden by the key field, only sent to `host`. */
let defaultKey = { key: '', host: '' };
export const setDefaultKey = (/** @type {string} */ key, /** @type {string} */ host) => (defaultKey = { key, host });

/** Committed values of the URL and key fields, so that half-typed ones are never requested. */
let tiles = { url: '', key: '' };
export const setTiles = (/** @type {string} */ url, /** @type {string} */ key) => (tiles = { url, key });

const defaultKeyFor = (/** @type {string} */ url) => (providerHost(url) === defaultKey.host ? defaultKey.key : '');
export const hasDefaultKey = () => !!defaultKeyFor(tiles.url);

/** The tile URL template with the API key filled in, or '' if a key is required but missing. */
export function tileTemplate() {
  const { url } = tiles;
  if (!url.includes('{key}')) return url;
  const key = tiles.key || defaultKeyFor(url);
  return key ? url.replace(/\{key\}/g, encodeURIComponent(key)) : '';
}

/** The template to draw, or 'none' when the basemap is off or unusable. */
export const activeBase = () => (ui.base.value === 'none' || !tileTemplate() ? 'none' : tileTemplate());

/** @returns {HeatOptions} */
export const heatOptions = () => ({
  width: +ui.width.value,
  bright: +ui.bright.value,
  glow: +ui.glow.value,
  grad: +ui.grad.value,
  lut: state.lut,
});

/** Heat options for an export: line width and glow radius are scaled by the "export line scale". */
export function exportHeatOptions() {
  const o = heatOptions();
  const scale = +ui.exscale.value;
  o.width *= scale;
  o.grad *= scale;
  return o;
}

/** Export region in world units: the selection, or else the current viewport. */
export function exportRegion() {
  if (state.sel) return state.sel;
  const { view, viewport } = state;
  const S = scaleOf(view.z);
  return {
    x0: view.cx - viewport.w / 2 / S,
    x1: view.cx + viewport.w / 2 / S,
    y0: view.cy - viewport.h / 2 / S,
    y1: view.cy + viewport.h / 2 / S,
  };
}

export const exportSize = () => calcExportSize(exportRegion(), +ui.px.value);
