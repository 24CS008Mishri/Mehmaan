'use client';

import { useEffect, useRef, useState } from 'react';
import * as Three from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Candidate } from './contracts';
import { modelNames, modelTasks } from './contracts';
import css from './training.module.css';

const palette: Record<string, number> = { active: 0x68dcdd, approved: 0xa8cff5, candidate: 0xb49aff, rejected: 0xf8a19c, retired: 0x8392b1 };

export default function Lineage({ models, selected, select }: {
  models: Candidate[]; selected?: string; select: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<{ focus: (id?: string) => void } | undefined>(undefined);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    const element = host.current;
    if (!element || !models.length) return;
    let renderer: Three.WebGLRenderer;
    try { renderer = new Three.WebGLRenderer({ antialias: true }); }
    catch { queueMicrotask(() => setAvailable(false)); return; }
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    element.append(canvas);
    const scene = new Three.Scene();
    scene.background = new Three.Color(0x101727);
    const camera = new Three.PerspectiveCamera(42, 1, 0.1, 150);
    const controls = new OrbitControls(camera, canvas);
    const geometry = new Three.SphereGeometry(.23, 16, 12);
    const lines = new Three.LineBasicMaterial({ color: 0x695d96 });
    const nodes = new Map<string, Three.Mesh<Three.SphereGeometry, Three.MeshBasicMaterial>>();
    const counts = new Map<string, number>();
    const materials = new Map<string, Three.MeshBasicMaterial>();
    for (const model of [...models].sort((a, b) => a.version - b.version)) {
      const row = counts.get(model.model_task) ?? 0;
      counts.set(model.model_task, row + 1);
      const key = model.status;
      if (!materials.has(key)) materials.set(key, new Three.MeshBasicMaterial({ color: palette[key] ?? 0xb49aff }));
      const node = new Three.Mesh(geometry, materials.get(key)!);
      node.position.set(row * 1.2, 1.8 - modelTasks.indexOf(model.model_task) * 1.15, (row % 2) * .25);
      node.userData.id = model.model_id;
      nodes.set(model.model_id, node);
      scene.add(node);
    }
    for (const model of models) {
      const current = nodes.get(model.model_id), parent = model.previous_model_id && nodes.get(model.previous_model_id);
      if (current && parent) scene.add(new Three.Line(new Three.BufferGeometry().setFromPoints([parent.position, current.position]), lines));
    }
    const center = new Three.Vector3((Math.max(1, ...counts.values()) - 1) * .60, 0, 0);
    const draw = () => renderer.render(scene, camera);
    const focus = (id?: string) => {
      controls.target.copy((id && nodes.get(id)?.position) || center);
      camera.position.copy(controls.target).add(new Three.Vector3(1.8, 2.2, id ? 5.4 : Math.max(8, center.x * 2.65)));
      for (const [key, mesh] of nodes) mesh.scale.setScalar(key === id ? 1.55 : 1);
      controls.update();
      draw();
    };
    controller.current = { focus };
    focus();
    controls.addEventListener('change', draw);
    const resize = () => {
      camera.aspect = element.clientWidth / Math.max(1, element.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(element.clientWidth, element.clientHeight, false);
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const ray = new Three.Raycaster();
    let origin: [number, number];
    const down = (event: PointerEvent) => { origin = [event.clientX, event.clientY]; };
    const up = (event: PointerEvent) => {
      if (!origin || Math.hypot(event.clientX - origin[0], event.clientY - origin[1]) > 5) return;
      const rectangle = canvas.getBoundingClientRect();
      ray.setFromCamera(new Three.Vector2((event.clientX - rectangle.left) / rectangle.width * 2 - 1,
        1 - (event.clientY - rectangle.top) / rectangle.height * 2), camera);
      const hit = ray.intersectObjects([...nodes.values()])[0];
      if (hit) select(hit.object.userData.id);
    };
    const lose = () => setAvailable(false);
    const restore = () => { setAvailable(true); draw(); };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('webglcontextlost', lose);
    canvas.addEventListener('webglcontextrestored', restore);
    return () => {
      controller.current = undefined;
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('webglcontextlost', lose);
      canvas.removeEventListener('webglcontextrestored', restore);
      controls.dispose();
      scene.children.forEach(child => { if (child instanceof Three.Line) child.geometry.dispose(); });
      geometry.dispose();
      lines.dispose();
      materials.forEach(material => material.dispose());
      renderer.dispose();
      canvas.remove();
    };
  }, [models, select]);
  useEffect(() => { controller.current?.focus(selected); }, [models, selected]);
  return <section className={css.card} aria-label="Model lineage">
    <h2>Model lineage</h2>
    <p>Model versions by family. Lines show recorded predecessor links.</p>
    {models.length > 0 && <div ref={host} className={css.lineage} hidden={!available} />}
    {!available && <p role="status">3D is unavailable. Use the version list to inspect the same records.</p>}
    {!models.length && <p>No model versions match the current filters.</p>}
    {available && models.length > 0 && <button type="button" onClick={() => controller.current?.focus()}>Reset lineage camera</button>}
    <div className={css.familyTabs} aria-label="Lineage versions">{models.map(model => <button key={model.model_id}
      aria-pressed={selected === model.model_id} onClick={() => select(model.model_id)}>
      {modelNames[model.model_task]} v{model.version} · {model.status}
    </button>)}</div>
  </section>;
}
