// Run from the repository root against the locally running preview.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const evidence = process.env.PREVIEW_EVIDENCE ?? fileURLToPath(new URL('../verification/phase4a/', import.meta.url));
const [firstSample] = JSON.parse(readFileSync(new URL('../phase3/delivery-replay.json', import.meta.url), 'utf8'));
const firstPose = [...firstSample.pose, firstSample.lid].map(value => value.toFixed(4)).join(',');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(60000);
  const errors = [], pal = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/pal') pal.push(request.method()); });
  await page.goto(`http://127.0.0.1:${Number(process.env.PREVIEW_PORT || 3000)}/simulation/preview`);
  const button = name => page.getByRole('button', { name, exact: true });
  const floors = [['ground', 'Ground floor'], ['first', 'First floor'], ['second', 'Second floor']];
  async function inspect(id, name, floor) {
    await button(name).click();
    const canvas = page.locator('canvas[data-view="' + id + '"]');
    await canvas.waitFor();
    const expected = Array.from({ length: 8 }, (_, i) => String(100 * floor + i + 1));
    const labels = page.getByRole('list', { name: 'Floor plan labels' }).getByRole('listitem');
    assert.deepEqual(await labels.allTextContents(), [...expected, 'Service lift']);
    const bounds = await canvas.boundingBox();
    const boxes = await labels.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    for (const [i, box] of boxes.entries()) {
      assert(box.width > 0 && box.height > 0 && box.left >= bounds.x && box.top >= bounds.y &&
        box.right <= bounds.x + bounds.width && box.bottom <= bounds.y + bounds.height, 'Clipped label ' + i);
      for (const other of boxes.slice(0, i)) assert(box.right <= other.left || box.left >= other.right ||
        box.bottom <= other.top || box.top >= other.bottom, 'Overlapping room or landing labels');
    }
    console.log(name, expected.join(', '), '+ Service lift — all visible and distinct at', page.viewportSize().width, 'px');
  }
  await page.locator('canvas[data-view="exterior"]').waitFor();
  await button('Room 102 replay').click();
  await page.locator(`canvas[data-view="ground"][data-pose="${firstPose}"]`).waitFor();
  await button('Exterior').click();
  await page.locator('canvas[data-view="exterior"]').waitFor();
  await page.screenshot({ path: evidence + 'exterior.png' });
  for (const [i, [id, name]] of floors.entries()) {
    await inspect(id, name, i + 1);
    await page.screenshot({ path: evidence + id + '.png' });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [i, [id, name]] of floors.entries()) await inspect(id, name, i + 1);
  await button('Exterior').click(); await page.locator('canvas[data-view="exterior"]').waitFor();
  await button('Reset view').click();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: evidence + 'mobile.png' });
  await page.setViewportSize({ width: 960, height: 900 });
  await button('Ground floor').click();
  const floorCanvas = page.locator('canvas[data-view="ground"]');
  await floorCanvas.waitFor();
  const center = await floorCanvas.boundingBox();
  await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
  await page.mouse.down();
  await page.mouse.move(center.x + center.width / 2 + 35, center.y + center.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const plan = page.getByRole('list', { name: 'Floor plan labels' }).getByRole('listitem');
  const anchors = () => plan.evaluateAll(nodes => nodes.map(n => [n.textContent, n.style.left, n.style.top]));
  const beforeReplay = await anchors();
  const originalCanvas = await floorCanvas.elementHandle();
  await button('Room 102 replay').click();
  const robot = page.locator('canvas[data-view="ground"][data-pose]:not([data-pose=""])');
  await robot.waitFor(); const initial = await robot.getAttribute('data-pose');
  assert(await robot.evaluate((node, original) => node === original, originalCanvas));
  assert.deepEqual(await anchors(), beforeReplay);
  await button('Play delivery').click();
  await page.waitForFunction(old => document.querySelector('canvas')?.dataset.pose !== old, initial);
  await button('Pause').click();
  const slider = page.getByRole('slider');
  await slider.fill('39');
  await page.getByText(/Waiting for collection/).waitFor();
  await page.waitForFunction(() => {
    const [x, y, , lid] = (document.querySelector('canvas')?.dataset.pose || '').split(',').map(Number);
    return Math.hypot(x - 5.42, y - 4.10) < .15 && lid > 1;
  });
  const [x, y, , lid] = (await robot.getAttribute('data-pose')).split(',').map(Number);
  assert(Math.hypot(x - 5.42, y - 4.10) < .15 && lid > 1);
  await page.screenshot({ path: evidence + 'replay-room102.png' });
  await button('Follow robot').click(); await page.locator('canvas[data-camera="follow"]').waitFor();
  await page.getByRole('slider').press('End');
  await page.getByText(/Back at the dock/).waitFor();
  await button('Ground floor').click(); await page.locator('canvas[data-view="ground"]').waitFor();
  await page.locator('canvas[data-view="ground"][data-pose=""]').waitFor();
  (await anchors()).forEach(([name, left, top], i) => {
    assert.equal(name, beforeReplay[i][0]);
    assert(Math.abs(parseFloat(left) - parseFloat(beforeReplay[i][1])) < .001);
    assert(Math.abs(parseFloat(top) - parseFloat(beforeReplay[i][2])) < .001);
  });
  console.log('PASS replay shares the rotated ground-floor canvas and all nine label positions. Recorded collection pose:', x, y, 'lid:', lid);
  assert.deepEqual(pal, []); assert.deepEqual(errors, []);
  console.log('PASS recorded motion, pause, follow, seek to dock, return to cutaway; zero PAL requests and page errors.');
} finally {
  await browser.close();
}
