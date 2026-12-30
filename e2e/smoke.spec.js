import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { gpx, makeZip } from '../test/helpers.js';

/** A zip with 40 short runs/rides over four years. */
async function sampleZip() {
  const files = {};
  for (let i = 0; i < 40; i++) {
    const points = Array.from({ length: 60 }, (_, k) => [
      8.5 + k * 0.001 + i * 0.0003,
      50 + Math.sin(k / 6 + i) * 0.01 + i * 0.0005,
    ]);
    files[`activities/${i}.gpx`] = gpx(points, {
      type: i % 3 ? 'running' : 'cycling',
      time: `${2019 + (i % 4)}-05-04T10:00:00Z`,
    });
  }
  return Buffer.from(await makeZip(files).arrayBuffer());
}

/** Uncaught errors and console.error output seen by each test. */
const problems = new WeakMap();

test.beforeEach(({ page }) => {
  const list = [];
  problems.set(page, list);
  page.on('pageerror', (e) => list.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && list.push(`console.error: ${m.text()}`));
});

// Any error fails the test: this catches broken wiring between modules.
test.afterEach(({ page }) => {
  expect(problems.get(page)).toEqual([]);
});

test('import, render, persist and export', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#loadmsg')).toContainText('No data yet');

  // import
  await page
    .locator('#upfile')
    .setInputFiles({ name: 'export.zip', mimeType: 'application/zip', buffer: await sampleZip() });
  await expect(page.locator('#upstat')).toContainText('Loaded 40 activities');
  await expect(page.locator('#count')).toHaveText('40 of 40 activities');
  await expect(page.locator('.chip')).toHaveText(['Run · 26', 'Ride · 14', '2019', '2020', '2021', '2022']);

  // the heat layer is drawn
  await expect
    .poll(() =>
      page.locator('#view').evaluate((/** @type {HTMLCanvasElement} */ c) => {
        const { data } = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(
          0,
          0,
          c.width,
          c.height,
        );
        let bright = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 60) bright++;
        return bright;
      }),
    )
    .toBeGreaterThan(1000);

  // filtering updates the count
  await page.locator('.chip', { hasText: 'Ride' }).click();
  await expect(page.locator('#count')).toHaveText('26 of 40 activities');
  await page.locator('.chip', { hasText: 'Ride' }).click();

  // year recap: the newest year, compared with the one before
  await page.locator('#recapbtn').click();
  await expect(page.locator('#recapyear')).toHaveValue('2022');
  await expect(page.locator('#recap .card h3')).toHaveText(['Cycling', 'Running']);
  await expect(page.locator('#recap')).toContainText('Farthest from home');
  await page.locator('#recapyear').selectOption('2020');
  await expect(page.locator('#recap')).toContainText('2020 compared with all of 2019');
  await page.keyboard.press('Escape');
  await expect(page.locator('#recap')).toBeHidden();

  // PNG export of a selected area
  await page.locator('#selbtn').click();
  await expect(page.locator('#selhint')).toContainText('Selection →');
  await page.locator('#px').selectOption('2000');
  const [png] = await Promise.all([page.waitForEvent('download'), page.locator('#exbtn').click()]);
  expect(png.suggestedFilename()).toMatch(/^heatmap_2000x\d+\.png$/);
  const head = (await readFile(await png.path())).subarray(0, 8);
  expect([...head]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // short video export (WebM via WebCodecs, or MediaRecorder as fallback)
  await page.locator('#fps').selectOption('24');
  await page.locator('#vpx').selectOption('1280');
  await page.locator('#durn').fill('1');
  const [video] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.locator('#vidbtn').click(),
  ]);
  expect(video.suggestedFilename()).toMatch(/^heatmap_\d+x\d+\.(webm|mp4)$/);
  expect((await readFile(await video.path())).length).toBeGreaterThan(1000);
  await expect(page.locator('#vidbtn')).toHaveText('Export video');
  await expect(page.locator('#exbtn')).toBeEnabled();

  // the data survives a reload
  await page.reload();
  await expect(page.locator('#count')).toHaveText('40 of 40 activities');
  await expect(page.locator('#loading')).toHaveCount(0);

  // until it is deleted
  page.on('dialog', (d) => d.accept());
  await page.locator('#delbtn').click();
  await expect(page.locator('#loadmsg')).toContainText('No data yet');
});

test('rejects a zip without activities', async ({ page }) => {
  await page.goto('/');
  const zip = Buffer.from(await makeZip({ 'readme.txt': 'x' }).arrayBuffer());
  await page.locator('#upfile').setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: zip });
  await expect(page.locator('#loadmsg')).toContainText('Failed: No activities');
});

test('API keys are only sent complete and to their own provider', async ({ page }) => {
  /** @type {URL[]} */
  const requests = [];
  await page.route(/^https:/, (route) => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
  });
  await page.goto('/');
  await page
    .locator('#upfile')
    .setInputFiles({ name: 'export.zip', mimeType: 'application/zip', buffer: await sampleZip() });
  await expect(page.locator('#count')).toHaveText('40 of 40 activities');

  await page.locator('#tkey').pressSequentially('secret');
  await page.keyboard.press('Enter');
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  expect(new Set(requests.map((u) => u.searchParams.get('key')))).toEqual(new Set(['secret']));

  requests.length = 0;
  await page.locator('#base').selectOption({ label: 'Stadia Alidade Smooth' });
  await expect(page.locator('#tkey')).toHaveValue('');
  await expect(page.locator('#status')).toContainText('Enter an API key');
  expect(requests.filter((u) => u.hostname.endsWith('stadiamaps.com'))).toEqual([]);

  await page.locator('#base').selectOption({ label: 'CARTO Light' });
  await expect(page.locator('#tkey')).toHaveValue('secret');
});

test('the canvas matches its size on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  await page
    .locator('#upfile')
    .setInputFiles({ name: 'export.zip', mimeType: 'application/zip', buffer: await sampleZip() });
  await expect(page.locator('#count')).toHaveText('40 of 40 activities');
  await expect
    .poll(() =>
      page
        .locator('#view')
        .evaluate((/** @type {HTMLCanvasElement} */ c) => Math.abs(c.height - c.clientHeight * devicePixelRatio)),
    )
    .toBeLessThan(1);
});

test('a PNG export waiting for a tile can be cancelled', async ({ page }) => {
  await page.route(/^https:/, () => {}); // never answers
  await page.goto('/');
  await page
    .locator('#upfile')
    .setInputFiles({ name: 'export.zip', mimeType: 'application/zip', buffer: await sampleZip() });
  await expect(page.locator('#count')).toHaveText('40 of 40 activities');
  await page.locator('#base').selectOption({ label: 'Esri Satellite (no key)' });
  await page.locator('#px').selectOption('2000');
  await page.locator('#exbtn').click();
  await expect(page.locator('#status')).toContainText('Loading map tiles');
  await expect(page.locator('#vidbtn')).toBeDisabled();
  await expect(page.locator('#exbtn')).toHaveText('Cancel');
  await page.locator('#exbtn').click();
  await expect(page.locator('#status')).toHaveText('Cancelled.');
  await expect(page.locator('#exbtn')).toHaveText('Export PNG');
  await expect(page.locator('#vidbtn')).toBeEnabled();
});
