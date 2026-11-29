'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import type { SimulationFrame } from '../workflows/robotics/simulation-protocol';
import type { FrameSource } from './RobotSimulation';

/**
 * The MuJoCo scene drawn with three.js. Physics runs in workflows/robotics/physics.worker.ts;
 * this component only turns its geom poses into meshes. The model uses boxes,
 * cylinders, spheres and a plane (no mesh files), so each geom maps to one
 * three.js primitive.
 *
 * MuJoCo is Z-up. "follow" looks straight down with +x to the right, like
 * the desktop viewer; the engine cuts to the model's desk and room cameras
 * during the loading scene and the hand-over.
 */

const FOLLOW_HEIGHT = 4.5;

export interface RobotViewportProps {
  source: FrameSource;
  acceptsFrame?: (frame: SimulationFrame) => boolean;
  style?: CSSProperties;
}

export default function RobotViewport({ source, acceptsFrame, style }: RobotViewportProps) {
  const mount = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Connecting to live simulation…');
  const filter = useRef(acceptsFrame);
  useEffect(() => { filter.current = acceptsFrame; }, [acceptsFrame]);

  useEffect(() => {
    const el = mount.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      const timer = window.setTimeout(() => setStatus('Live view is unavailable in this browser.'), 0);
      return () => window.clearTimeout(timer);
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', visibility: 'hidden' });
    el.appendChild(canvas);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#15191f');
    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(2, -3, 6);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
    camera.up.set(0, 1, 0);
    camera.position.set(0, 0, FOLLOW_HEIGHT);
    camera.lookAt(0, 0, 0);

    let visible = false;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      visible = w > 0 && h > 0;
      if (!visible) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : undefined;
    ro?.observe(el);
    if (!ro) window.addEventListener('resize', resize);

    const meshes: (THREE.Mesh | null)[] = [];
    const mat4 = new THREE.Matrix4();
    let failed = false;
    let showingFrame = false;
    function fail(message: string) {
      if (failed) return;
      failed = true;
      canvas.style.visibility = 'hidden';
      setStatus(message);
    }
    const contextLost = (event: Event) => {
      event.preventDefault();
      fail('The browser lost the live view.');
    };
    canvas.addEventListener('webglcontextlost', contextLost);

    const msg = source.geometry;
    for (let i = 0; i < msg.ngeom; i++) {
      const type = msg.geomType[i], s = msg.geomSize.subarray(i * 3, i * 3 + 3);
      const a = msg.rgba[i * 4 + 3];
      if (msg.geomGroup[i] >= 3 || a === 0) { meshes.push(null); continue; }
      let geo: THREE.BufferGeometry | null = null;
      if (type === 0) geo = new THREE.PlaneGeometry(s[0] > 0 ? 2 * s[0] : 20, s[1] > 0 ? 2 * s[1] : 20);
      else if (type === 2) geo = new THREE.SphereGeometry(s[0], 20, 14);
      else if (type === 3) geo = new THREE.CapsuleGeometry(s[0], 2 * s[1], 6, 14).rotateX(Math.PI / 2);
      else if (type === 5) geo = new THREE.CylinderGeometry(s[0], s[0], 2 * s[1], 24).rotateX(Math.PI / 2);
      else if (type === 6) geo = new THREE.BoxGeometry(2 * s[0], 2 * s[1], 2 * s[2]);
      if (!geo) { meshes.push(null); continue; }
      const color = new THREE.Color(msg.rgba[i * 4], msg.rgba[i * 4 + 1], msg.rgba[i * 4 + 2]);
      // past the floor's edge, show more floor rather than a void
      if (type === 0) scene.background = color.clone().multiplyScalar(0.9);
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, transparent: a < 1, opacity: a }));
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      meshes.push(mesh);
    }
    const camMat = new THREE.Matrix4(), scale = new THREE.Vector3();
    const unsubscribe = source.subscribe((frame) => {
      if (!ro && !visible) resize();
      if (failed || !visible || (filter.current && !filter.current(frame))) {
        canvas.style.visibility = 'hidden';
        return;
      }
      const { xpos, xmat, robot, camera: cam } = frame;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (!mesh) continue;
        const r = xmat.subarray(i * 9, i * 9 + 9);
        mat4.set(r[0], r[1], r[2], xpos[i * 3],
                 r[3], r[4], r[5], xpos[i * 3 + 1],
                 r[6], r[7], r[8], xpos[i * 3 + 2],
                 0, 0, 0, 1);
        mesh.matrix.copy(mat4);
      }
      if (cam.pos && cam.mat) {
        // MuJoCo cameras look down their -z with +y up, same as three.js
        const r = cam.mat;
        camMat.set(r[0], r[1], r[2], cam.pos[0], r[3], r[4], r[5], cam.pos[1], r[6], r[7], r[8], cam.pos[2], 0, 0, 0, 1);
        camMat.decompose(camera.position, camera.quaternion, scale);
        if (camera.fov !== cam.fovy) { camera.fov = cam.fovy ?? 45; camera.updateProjectionMatrix(); }
      } else {
        if (camera.fov !== 45) { camera.fov = 45; camera.updateProjectionMatrix(); }
        camera.up.set(0, 1, 0);
        // same corridor width in view whatever the pane's shape
        camera.position.set(robot.x, robot.y, FOLLOW_HEIGHT * Math.max(1, 1.6 / camera.aspect));
        camera.lookAt(robot.x, robot.y, 0);
      }
      try {
        renderer.render(scene, camera);
        canvas.style.visibility = 'visible';
        if (!showingFrame) { showingFrame = true; setStatus(''); }
      } catch {
        fail('The robot scene could not be rendered.');
      }
    });

    return () => {
      unsubscribe();
      ro?.disconnect();
      if (!ro) window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', contextLost);
      for (const mesh of meshes) {
        mesh?.geometry.dispose();
        if (mesh?.material instanceof THREE.Material) mesh.material.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [source]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 320, ...style }}>
      <div ref={mount} style={{ position: 'absolute', inset: 0 }} />
      {status && (
        <div className="text-muted" role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {status}
        </div>
      )}
    </div>
  );
}
