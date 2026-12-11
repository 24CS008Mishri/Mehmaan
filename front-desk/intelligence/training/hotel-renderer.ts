import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export function mountHotel(host: HTMLDivElement, choose: (room: number) => void, selectStage: (stage: number) => void) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  host.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38, 1, .1, 100);
  const location = new T.Vector3(10.8, 8.8, 14.8);
  const focus = new T.Vector3(0, 1, 0);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 9;
  controls.maxDistance = 39;
  const roomShape = new T.BoxGeometry(.82, .51, 1.04);
  const rooms = new T.InstancedMesh(roomShape, new T.MeshLambertMaterial(), 120);
  const windows = new T.InstancedMesh(new T.BoxGeometry(.54, .27, .025), new T.MeshBasicMaterial(), 120);
  const slabs = new T.InstancedMesh(new T.BoxGeometry(10.2, .13, 3.7), new T.MeshLambertMaterial(), 6);
  const lifts = new T.InstancedMesh(new T.BoxGeometry(.83, .76, 2.1), new T.MeshLambertMaterial(), 6);
  const lobby = new T.Mesh(new T.BoxGeometry(10.7, .22, 4.4), new T.MeshLambertMaterial({ color: '#2c3b58' }));
  lobby.position.set(.26, .11, -.58);
  const entrance = new T.Mesh(new T.BoxGeometry(1.7, .17, 1.55), new T.MeshLambertMaterial({ color: '#4e5d88' }));
  entrance.position.set(0, .10, 1.88);
  const stages = new T.InstancedMesh(new T.IcosahedronGeometry(.25, 1), new T.MeshBasicMaterial(), 7);
  const deck = new T.GridHelper(14, 28, '#4c5387', '#232944');
  scene.add(lobby, entrance, slabs, lifts, rooms, windows, stages, deck, new T.HemisphereLight('#eddcff', '#67729c', 2.1));
  const matrix = new T.Matrix4();
  const color = new T.Color();
  const pointer = new T.Vector2(), ray = new T.Raycaster();
  const origin = new T.Vector2();
  const path = new T.BufferGeometry().setFromPoints([new T.Vector3(-4.5, .27, 4), new T.Vector3(4.5, .27, 4)]);
  scene.add(new T.Line(path, new T.LineBasicMaterial({ color: '#7c64aa' })));
  let frame = 0, dirty = true, active = -1, transition = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particle = new T.Mesh(new T.SphereGeometry(.11, 12, 8), new T.MeshBasicMaterial({ color: '#dcccff' }));
  particle.visible = false;
  scene.add(particle);
  for (let i = 0; i < 7; i++) stages.setMatrixAt(i, matrix.makeTranslation(-4.5 + i * 1.5, .27, 4));
  stages.computeBoundingSphere();
  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    if (document.hidden) return;
    const elapsed = now - transition;
    const moving = active > 0 && elapsed < 850 && !reduced.matches;
    if (!dirty && !moving && !particle.visible) return;
    dirty = false;
    particle.visible = moving;
    if (moving) particle.position.set(-4.5 + (active - 1 + elapsed / 850) * 1.5, .27, 4);
    renderer.render(scene, camera);
  }
  const observer = new ResizeObserver(() => {
    camera.aspect = host.clientWidth / Math.max(host.clientHeight, 1);
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
    dirty = true;
  });
  observer.observe(host);
  const reset = () => {
    camera.position.copy(location);
    controls.target.copy(focus);
    controls.update();
    dirty = true;
  };
  controls.addEventListener('change', () => { dirty = true; });
  renderer.domElement.onpointerdown = event => origin.set(event.clientX, event.clientY);
  renderer.domElement.onpointerup = event => {
    if (origin.distanceTo(pointer.set(event.clientX, event.clientY)) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects([rooms, stages])[0];
    if (hit?.instanceId !== undefined) (hit.object === rooms ? choose : selectStage)(hit.instanceId);
  };
  reset();
  frame = requestAnimationFrame(draw);
  return {
    reset,
    update(count: number, occupied: number, selected: number, floor: number, scenario: string) {
      rooms.count = count;
      windows.count = count;
      slabs.count = Math.ceil(count / 20);
      lifts.count = slabs.count;
      for (let level = 0; level < slabs.count; level++) {
        const muted = floor >= 0 && floor !== level;
        const height = level * .84;
        slabs.setMatrixAt(level, matrix.makeTranslation(.26, .28 + height, -.64));
        slabs.setColorAt(level, color.set(muted ? '#202941' : '#516686'));
        lifts.setMatrixAt(level, matrix.makeTranslation(4.75, .71 + height, -.67));
        lifts.setColorAt(level, color.set(muted ? '#222d42' : '#5b5d85'));
      }
      for (let i = 0; i < count; i++) {
        const level = Math.floor(i / 20);
        const room = i % 20;
        const x = (room % 10 - 4.5) * .93;
        const y = level * .84 + .61;
        const z = room < 10 ? -1.73 : .46;
        const muted = floor >= 0 && floor !== level;
        rooms.setMatrixAt(i, matrix.makeTranslation(x, y, z));
        windows.setMatrixAt(i, matrix.makeTranslation(x, y + .03, z + (room < 10 ? -.53 : .53)));
        const filled = i * occupied % count >= count - occupied;
        rooms.setColorAt(i, color.set(i === selected ? '#b9a3ff' : muted ? '#252a44' : filled ? '#355a78' : '#414765'));
        windows.setColorAt(i, color.set(i === selected ? '#eddbff' : muted ? '#2d3853' : !filled ? '#6c638e' :
          scenario === 'shortage' ? '#ffab8b' : scenario === 'festival' ? '#c69aff' :
            scenario === 'congestion' ? '#93b0ff' : '#72ddea'));
      }
      for (const mesh of [rooms, windows, slabs, lifts]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      dirty = true;
    },
    stage(stage: number) {
      if (stage !== active) transition = performance.now();
      active = stage;
      for (let i = 0; i < 7; i++) stages.setColorAt(i, color.set(i === active ? '#cbb1ff' : '#51527f'));
      if (stages.instanceColor) stages.instanceColor.needsUpdate = true;
      dirty = true;
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      scene.traverse(object => {
        if (object instanceof T.Mesh || object instanceof T.Line) {
          object.geometry.dispose();
          object.material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
