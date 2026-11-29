import { copyFileSync, mkdirSync } from 'node:fs';

const target = new URL('../public/mujoco/', import.meta.url);
mkdirSync(target, { recursive: true });
for (const file of ['mujoco.js', 'mujoco.wasm']) {
  copyFileSync(new URL('../node_modules/@mujoco/mujoco/' + file, import.meta.url), new URL(file, target));
}
