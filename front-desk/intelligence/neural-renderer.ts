import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { eventModules, modules, type Activity, type Module } from './contracts';
import { createHolographicBrain } from './holographic-brain';

const ids = Object.keys(modules) as Module[];
const initialView = new T.Vector3(.3, .4, 12.3);
const center = new T.Vector3();
export function mountNeuralScene(host: HTMLDivElement, select: (id: Module) => void) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  host.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(43, 1, .1, 100);
  camera.position.copy(initialView);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 5;
  controls.maxDistance = 23;
  controls.enableDamping = true;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = new T.Vector2(), ray = new T.Raycaster();
  const projected = new T.Vector3();
  const geometry = new T.SphereGeometry(.23, 18, 12);
  const pulseGeometry = new T.SphereGeometry(.085, 10, 8);
  const labels = new Map<Module, HTMLSpanElement>();
  const curves = new Map<Module, T.QuadraticBezierCurve3>();
  const nodes: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>[] = [];
  const active: { mesh: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>; curve: T.QuadraticBezierCurve3; time: number }[] = [];
  const signaled = new Set<Module>();
  let target: T.Vector3 | null = null, frame = 0, visible = true;
  let origin: [number, number] | undefined;
  scene.add(createHolographicBrain());
  for (const id of ids) {
    const { color, position, label } = modules[id];
    const point = new T.Vector3(...position);
    const curve = new T.QuadraticBezierCurve3(point, point.clone().multiplyScalar(.5).add(new T.Vector3(0, .3, .6)), center);
    curves.set(id, curve);
    scene.add(new T.Line(new T.BufferGeometry().setFromPoints(curve.getPoints(36)),
      new T.LineBasicMaterial({ color, transparent: true, opacity: .32 })));
    const node = new T.Mesh(geometry, new T.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: .83 }));
    node.position.copy(point);
    node.userData.id = id;
    nodes.push(node);
    scene.add(node);
    const caption = document.createElement('span');
    caption.textContent = label;
    caption.dataset.module = id;
    caption.style.color = color;
    host.append(caption);
    labels.set(id, caption);
  }
  const width = () => host.clientWidth, height = () => host.clientHeight;
  function resize() {
    camera.aspect = Math.max(width(), 1) / Math.max(height(), 1);
    camera.updateProjectionMatrix();
    renderer.setSize(width(), height());
  }
  const size = new ResizeObserver(resize);
  size.observe(host);
  const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
  intersection.observe(host);
  function hit(event: PointerEvent) {
    const bounds = renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2);
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects(nodes)[0]?.object.userData.id as Module | undefined;
  }
  renderer.domElement.onpointermove = event => { renderer.domElement.style.cursor = hit(event) ? 'pointer' : 'grab'; };
  renderer.domElement.onpointerdown = event => { origin = [event.clientX, event.clientY]; target = null; };
  renderer.domElement.onpointerup = event => {
    const id = hit(event);
    if (id && origin && Math.hypot(event.clientX - origin[0], event.clientY - origin[1]) < 5) select(id);
    origin = undefined;
  };
  function removePulse(index: number) {
    const [{ mesh }] = active.splice(index, 1);
    scene.remove(mesh);
    mesh.material.dispose();
  }
  let last = 0;
  function draw(now: number) {
    frame = requestAnimationFrame(draw);
    if (!visible || document.hidden || now - last < 30) return;
    last = now;
    if (target) {
      controls.target.lerp(target, reduced.matches ? 1 : .14);
      if (controls.target.distanceToSquared(target) < .001) target = null;
    }
    controls.enableDamping = !reduced.matches;
    controls.update();
    for (let index = active.length - 1; index >= 0; index--) {
      const entry = active[index];
      const elapsed = (now - entry.time) / 1400;
      if (elapsed >= 1) removePulse(index);
      else entry.mesh.position.copy(entry.curve.getPoint(reduced.matches ? 0 : elapsed));
    }
    renderer.render(scene, camera);
    for (const node of nodes) {
      projected.copy(node.position).project(camera);
      const label = labels.get(node.userData.id)!;
      label.style.transform = `translate3d(${(projected.x + 1) * width() / 2}px,${(1 - projected.y) * height() / 2 + 14}px,0) translateX(-50%)`;
    }
  }
  resize();
  frame = requestAnimationFrame(draw);
  return {
    focus(id: Module | null) {
      target = id ? new T.Vector3(...modules[id].position).multiplyScalar(.42) : center.clone();
      if (!id) camera.position.copy(initialView);
    },
    pulse(events: Activity[]) {
      for (const id of events.flatMap(eventModules)) {
        const curve = curves.get(id);
        if (!curve) continue;
        if (active.length >= 24) removePulse(0);
        const mesh = new T.Mesh(pulseGeometry, new T.MeshBasicMaterial({ color: modules[id].color }));
        mesh.position.copy(curve.getPoint(0));
        scene.add(mesh);
        active.push({ mesh, curve, time: performance.now() });
        renderer.domElement.dataset.lastSignal = id;
        signaled.add(id);
        renderer.domElement.dataset.signaledModules = [...signaled].join(' ');
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      size.disconnect();
      intersection.disconnect();
      controls.dispose();
      scene.traverse(object => {
        if (object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points) {
          object.geometry.dispose();
          object.material.dispose();
        }
      });
      pulseGeometry.dispose();
      labels.forEach(label => label.remove());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
