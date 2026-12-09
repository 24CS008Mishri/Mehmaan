import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

export async function captureCrossing(page, base, out, mission, servers) {
  await page.goto(base + '/?tab=fleet');
  const toggle=page.getByRole('button',{name:'LiDAR view',exact:true}).last();
  if(await toggle.getAttribute('aria-pressed')!=='true')await toggle.click();
  const panel = page.locator('aside').filter({ has: page.getByLabel('Measured scan and Nav2 plan') });
  await panel.waitFor();
  const log = out + 'pedestrian.log';
  const fd = openSync(log, 'w');
  const actor = spawn('python3', ['-u', 'ROS2 Simulation/phase4b1/scenarios.py', 'crossing',
    '--observe-mission', mission], { stdio: ['ignore', fd, fd] });
  closeSync(fd);
  servers.push(actor);
  let done = false;
  let frames = 0;
  const capture = (async () => {
    while (!done && frames < 3) {
      const status = await panel.innerText();
      const following = status.includes('Path clear');
      const yielding = status.includes('Obstacle detected · Stopped');
      const present = readFileSync(log, 'utf8').includes('/world/hotel_ground/create');
      const name = frames === 0 && following ? '01-approach'
        : frames === 1 && present && yielding ? '02-yield'
        : frames === 2 && following ? '03-continued' : null;
      if (name) {
        await page.screenshot({ path: out + name + '.png', timeout: 10000 });
        frames++;
      }
      await delay(100);
    }
  })();
  return { async finish() {
    done = true;
    await capture;
    assert.equal(actor.exitCode, 0, 'Pedestrian scenario did not finish');
    assert.equal(frames, 3, 'Expected approach, yield and continued motion in order');
  } };
}
