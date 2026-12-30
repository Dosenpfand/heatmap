import { ui, setStatus } from './dom.js';
import { initExportButton } from './export-button.js';
import { create2d, download, drawAttribution, drawStats, drawTitle, sleep } from './export-common.js';
import { renderHeat } from './heat.js';
import { sumStats } from './lib/stats.js';
import { tilesForView } from './lib/tiles.js';
import { activeBase, background, exportCaption, exportHeatOptions, exportRegion, exportSize } from './settings.js';
import { scaleOf, state, visibleTracks } from './state.js';
import { drawTiles, loadTiles, missingTiles } from './tile-cache.js';

/** Renders the selected area to a PNG and downloads it. */
async function exportPng(/** @type {AbortSignal} */ signal) {
  const sel = exportRegion();
  // everything is captured up front, as it may change while exporting
  const { data } = state;
  const tracks = visibleTracks();
  const caption = exportCaption();
  const bg = background();
  const dim = +ui.dim.value;
  const showStats = ui.showstats.checked;
  let missing = '';
  const [PW, PH] = exportSize();
  const selW = sel.x1 - sel.x0;
  const cx = (sel.x0 + sel.x1) / 2;
  const cy = (sel.y0 + sel.y1) / 2;
  const S = PW / selW; // px per world unit at export
  const k = PW / (selW * scaleOf(state.view.z)); // export px per preview css px
  const o = exportHeatOptions();
  const base = activeBase();
  const useBase = ui.exbase.checked && base !== 'none';
  setStatus('Rendering heat…');
  await sleep(30);
  signal.throwIfAborted();
  const heat = document.createElement('canvas');
  renderHeat(heat, { W: PW, H: PH, cx, cy, S, k }, o, data, tracks);
  setStatus(`Line width ${(o.width * k).toFixed(1)} px`);
  await sleep(30);
  signal.throwIfAborted();

  const { canvas: out, g } = create2d(PW, PH);
  g.imageSmoothingQuality = 'high';
  g.fillStyle = bg;
  g.fillRect(0, 0, PW, PH);
  if (useBase) {
    const list = tilesForView(base, cx, cy, S, PW, PH, true);
    setStatus(`Loading map tiles 0/${list.length}…`);
    if (list.length > 600) setStatus(`Many tiles (${list.length}) — this may take a while…`);
    const entries = await loadTiles(list, (done) => setStatus(`Loading map tiles ${done}/${list.length}…`), signal);
    missing = missingTiles(entries);
    g.globalAlpha = dim;
    drawTiles(g, list, entries, 0.6);
    g.globalAlpha = 1;
  }
  g.drawImage(heat, 0, 0);
  heat.width = heat.height = 1; // release the large bitmap
  if (showStats) drawStats(g, PW, PH, sumStats(tracks), { light: caption.light });
  drawTitle(g, PW, PH, caption);
  if (useBase) drawAttribution(g, base, PW, PH, caption.light);
  setStatus('Encoding PNG…');
  await sleep(30);
  signal.throwIfAborted();
  /** @type {Blob} */
  const blob = await new Promise((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed — try a smaller size'))), 'image/png'),
  );
  signal.throwIfAborted();
  download(blob, `heatmap_${PW}x${PH}.png`);
  setStatus(`Done — ${(blob.size / 1e6).toFixed(1)} MB, ${PW}×${PH}px${missing}`);
}

export function initImageExport() {
  initExportButton(ui.exbtn, 'image', exportPng);
}
