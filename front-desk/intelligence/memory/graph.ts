import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { MemoryRow } from '../../../lib/intelligence/memory/contracts';

export const colors: Record<string, string> = {
  consent: '#a8b3ce', preference: '#ba9cf9', episodic: '#62b9e5', procedural: '#e0b672',
  semantic: '#7fd7bc', operational: '#ec9ab3', evidence: '#798dad',
};
export const title = (row: MemoryRow) => {
  if (row.type === 'preference') return `Preferred ${row.content.kind === 'item' ? 'item' : 'language'} · ${row.content.value}`;
  if (row.type === 'procedural') return 'Order interpretation correction';
  if (row.type === 'semantic') return `Property guide · ${row.content.topic}`;
  if (row.key.startsWith('amendment-')) return 'Changed order choice';
  if (row.type === 'episodic') return typeof row.content.disposition === 'string' ? `Recommendation ${row.content.disposition}` :
    Array.isArray(row.content.shown) ? 'Recommendation exposure' : 'Confirmed PAL order';
  return row.type === 'consent' ? 'Stay personalization consent' : row.type;
};

export function mountGraph(host: HTMLDivElement, select: (id: string) => void, hover: (value: string) => void, lost: () => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.dataset.memoryCanvas = 'true';
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(43, 1, .1, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 3;
  controls.maxDistance = 28;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const geometry = new THREE.IcosahedronGeometry(.23, 1);
  const materials = new Map<string, THREE.MeshBasicMaterial>();
  function material(type: string) {
    const color = colors[type] ?? '#a8b3ce';
    if (!materials.has(type)) materials.set(type, new THREE.MeshBasicMaterial({ color }));
    return materials.get(type)!;
  }
  const edgeMaterial = new THREE.LineBasicMaterial({ color: '#405575', transparent: true, opacity: .62 });
  const pulseMaterial = new THREE.LineBasicMaterial({ color: '#cebafa', transparent: true, opacity: .9 });
  const nodes = new Map<string, THREE.Mesh>();
  const pulse = new Map<string, number>();
  const prior = new Map<string, string>();
  const pulseGeometry = new THREE.BufferGeometry();
  const pulsePositions = new THREE.BufferAttribute(new Float32Array(80 * 6), 3);
  pulsePositions.setUsage(THREE.DynamicDrawUsage);
  pulseGeometry.setAttribute('position', pulsePositions);
  const pulseLine = new THREE.LineSegments(pulseGeometry, pulseMaterial);
  pulseLine.frustumCulled = false;
  scene.add(pulseLine);
  let edges = new THREE.BufferGeometry();
  const edgeLine = new THREE.LineSegments(edges, edgeMaterial);
  scene.add(edgeLine);
  const origin = new THREE.Mesh(geometry, material('consent'));
  origin.scale.setScalar(1.6);
  scene.add(origin);
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let selected = '';
  let frame = 0;
  let focus: THREE.Vector3 | undefined;
  let initialized = false;
  let signature = '';
  let renderCount = 0;

  function draw(time: number) {
    frame = 0;
    let points = 0;
    for (const [id, start] of pulse) {
      const node = nodes.get(id);
      const fraction = (time - start) / 720;
      if (node && fraction < 1 && !reduced.matches) {
        node.scale.setScalar((id === selected ? 1.45 : 1) + Math.sin(fraction * Math.PI) * .55);
        const head = node.position.clone().multiplyScalar(Math.max(0, fraction));
        const tail = node.position.clone().multiplyScalar(Math.max(0, fraction - .24));
        pulsePositions.setXYZ(points++, tail.x, tail.y, tail.z);
        pulsePositions.setXYZ(points++, head.x, head.y, head.z);
      } else {
        node?.scale.setScalar(id === selected ? 1.45 : 1);
        pulse.delete(id);
      }
    }
    pulsePositions.needsUpdate = true;
    pulseGeometry.setDrawRange(0, points);
    renderer.domElement.dataset.activePaths = String(points / 2);
    if (focus) {
      const delta = focus.clone().sub(controls.target);
      const step = reduced.matches || delta.length() < .035 ? 1 : .18;
      controls.target.addScaledVector(delta, step);
      camera.position.addScaledVector(delta, step);
      if (step === 1) focus = undefined;
      controls.update();
    }
    renderer.render(scene, camera);
    renderer.domElement.dataset.drawCount = String(++renderCount);
    if (focus || pulse.size) schedule();
  }

  function schedule() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
  }
  const resize = new ResizeObserver(() => {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    schedule();
  });
  resize.observe(host);
  controls.addEventListener('change', schedule);
  document.addEventListener('visibilitychange', schedule);

  const reset = () => {
    focus = undefined;
    camera.position.set(0, 2.8, 12);
    controls.target.set(0, 0, 0);
    controls.update();
    schedule();
  };
  reset();
  function hit(event: PointerEvent) {
    const bounds = renderer.domElement.getBoundingClientRect();
    pointer.set(2 * (event.clientX - bounds.x) / bounds.width - 1, 1 - 2 * (event.clientY - bounds.y) / bounds.height);
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects([...nodes.values()])[0]?.object.userData;
  }
  let down: [number, number] | undefined;
  const start = (event: PointerEvent) => { down = [event.clientX, event.clientY]; focus = undefined; };
  const end = (event: PointerEvent) => {
    if (down && Math.hypot(event.clientX - down[0], event.clientY - down[1]) < 6) {
      const item = hit(event);
      if (item?.id) select(item.id);
    }
    down = undefined;
  };
  const move = (event: PointerEvent) => hover(hit(event)?.title ?? '');
  const leave = () => hover('');
  renderer.domElement.addEventListener('pointerdown', start);
  renderer.domElement.addEventListener('pointerup', end);
  renderer.domElement.addEventListener('pointermove', move);
  renderer.domElement.addEventListener('pointerleave', leave);
  renderer.domElement.addEventListener('webglcontextlost', lost);

  return {
    reset,
    update(rows: MemoryRow[], expanded: boolean) {
      const ordered = [...rows].sort((a, b) => a.type.localeCompare(b.type) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      const nextSignature = JSON.stringify([expanded, ordered.map(row => [row.id, row.version, row.related_event])]);
      if (nextSignature === signature) return;
      signature = nextSignature;
      const keep = new Set<string>();
      const positions: number[] = [];
      const groups = [...new Set(ordered.map(row => row.type))];
      ordered.forEach((row, index) => {
        const groupAngle = groups.indexOf(row.type) / groups.length * 2 * Math.PI;
        const angle = groupAngle + ((index % 7) - 3) * .16;
        const radius = 1.55 + (index % 5) * .46;
        const point = new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, (index % 6 - 2.5) * .46);
        place(row.id, row.type, point, title(row));
        positions.push(0, 0, 0, ...point.toArray());
        if (expanded && row.related_event) {
          const evidence = point.clone().multiplyScalar(1.25).add(new THREE.Vector3(0, .22, .2));
          place('evidence:' + row.id, 'evidence', evidence, 'Supporting activity');
          positions.push(...point.toArray(), ...evidence.toArray());
        }
      });
      function place(key: string, type: string, point: THREE.Vector3, label: string) {
        keep.add(key);
        let node = nodes.get(key);
        if (!node) {
          node = new THREE.Mesh(geometry, material(type));
          node.userData = { id: key.replace(/^evidence:/u, ''), title: label };
          nodes.set(key, node);
          scene.add(node);
        }
        node.position.copy(point);
        node.userData.title = label;
      }
      for (const [key, node] of nodes) if (!keep.has(key)) { scene.remove(node); nodes.delete(key); }
      if (rows.length) {
        edges.dispose();
        edges = new THREE.BufferGeometry();
        edges.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        edgeLine.geometry = edges;
      }
      edgeLine.visible = rows.length > 0;
      origin.visible = rows.length > 0;
      schedule();
    },
    observe(rows: MemoryRow[]) {
      for (const row of rows) {
        const signature = `${row.version}/${row.last_retrieved_at ?? ''}`;
        if (initialized && prior.get(row.id) !== signature) pulse.set(row.id, performance.now());
        prior.set(row.id, signature);
      }
      for (const id of prior.keys()) if (!rows.some(row => row.id === id)) prior.delete(id);
      initialized = true;
      schedule();
    },
    select(id: string, focusCamera: boolean) {
      nodes.get(selected)?.scale.setScalar(1);
      selected = id;
      const node = nodes.get(id);
      node?.scale.setScalar(1.45);
      if (focusCamera && node) focus = node.position.clone();
      schedule();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      controls.dispose();
      geometry.dispose();
      edges.dispose();
      edgeMaterial.dispose();
      pulseGeometry.dispose();
      pulseMaterial.dispose();
      for (const value of materials.values()) value.dispose();
      renderer.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
