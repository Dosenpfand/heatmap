import { setStatus } from './dom.js';
import { updateExportUI } from './map.js';
import { state } from './state.js';

/**
 * Makes a button run an export; while it runs, the button cancels it and other exports are disabled.
 * @param {HTMLButtonElement} btn
 * @param {'image' | 'video'} kind
 * @param {(signal: AbortSignal) => Promise<void>} run expected to throw once the signal is aborted
 */
export function initExportButton(btn, kind, run) {
  const label = btn.textContent;
  /** @type {AbortController | null} */
  let running = null;
  btn.addEventListener('click', async () => {
    if (running) return running.abort();
    running = new AbortController();
    const { signal } = running;
    state.exporting = kind;
    btn.textContent = 'Cancel';
    updateExportUI();
    try {
      await run(signal);
    } catch (err) {
      if (signal.aborted) setStatus('Cancelled.');
      else {
        console.error(err);
        setStatus('Export failed: ' + (err instanceof Error ? err.message : err));
      }
    } finally {
      running = null;
      state.exporting = '';
      btn.textContent = label;
      updateExportUI();
    }
  });
}
