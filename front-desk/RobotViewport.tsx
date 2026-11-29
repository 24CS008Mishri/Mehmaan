'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Cmd, Engine } from '../workflows/robotics/delivery-controller';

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

export type SimHandle = {
  send: (cmd: Cmd) => void;
  confirm: () => void; // the kiosk button: Bin loaded / collected
};
export type EngineState = { time: number; robot: Engine['robot']; tasks: Engine['tasks'] };

type Robot = { x: number; y: number; yawDeg: number };
type CamPose = { name: string; pos?: number[]; mat?: number[]; fovy?: number };

const FOLLOW_HEIGHT = 4.5;

export interface RobotViewportProps {
  onReady?: (h: SimHandle) => void;
  onRobot?: (r: Robot) => void;
  onState?: (s: EngineState) => void;
  onCamera?: (name: string) => void; // 'follow', 'desk_staff', 'room_3014', ...
  onError: (message: string) => void;
  onCommandError?: (message: string) => void;
  style?: React.CSSProperties;
}

export default function RobotViewport({ onReady, onRobot, onState, onCamera, onError, onCommandError, style }: RobotViewportProps) {
  const mount = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  // Latest callbacks for the long-lived worker handler, updated after render.
  const cb = useRef({ onReady, onRobot, onState, onCamera, onError, onCommandError });
  useEffect(() => { cb.current = { onReady, onRobot, onState, onCamera, onError, onCommandError }; });

  useEffect(() => {
    const el = mount.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      cb.current.onError('WebGL is unavailable in this browser.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workflows/robotics/physics.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      renderer.dispose();
      cb.current.onError('The simulation worker could not start.');
      return;
    }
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
    let robot: Robot = { x: 0, y: 0, yawDeg: 0 };
    let cam: CamPose = { name: 'follow' };
    let raf = 0;
    let failed = false;
    const startupTimer = window.setTimeout(() => fail('MuJoCo did not finish loading.'), 15_000);
    function fail(message: string) {
      if (failed) return;
      failed = true;
      window.clearTimeout(startupTimer);
      cancelAnimationFrame(raf);
      worker.terminate();
      cb.current.onError(message);
    }
    const contextLost = (event: Event) => {
      event.preventDefault();
      fail('The browser lost its WebGL connection.');
    };
    canvas.addEventListener('webglcontextlost', contextLost);

    worker.onerror = (event) => {
      event.preventDefault();
      fail('The simulation worker stopped responding.');
    };
    worker.onmessageerror = () => fail('The simulation worker sent an unreadable update.');
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.type === 'error') { fail('MuJoCo or its scene assets could not load.'); return; }
      if (msg.type === 'static') {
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
        window.clearTimeout(startupTimer);
        setLoading(false);
        cb.current.onReady?.({
          send: (cmd) => worker.postMessage({ type: 'cmd', cmd }),
          confirm: () => worker.postMessage({ type: 'confirm' }),
        });
      } else if (msg.type === 'frame') {
        const { xpos, xmat } = msg;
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
        robot = msg.robot;
        if (msg.camera.name !== cam.name) cb.current.onCamera?.(msg.camera.name);
        cam = msg.camera;
        cb.current.onRobot?.(robot);
      } else if (msg.type === 'state') {
        cb.current.onState?.({ time: msg.time, robot: msg.robot, tasks: msg.tasks });
      } else if (msg.type === 'cmdError') {
        cb.current.onCommandError?.('The simulator rejected the last command. Check the delivery and try again.');
      }
    };

    const camMat = new THREE.Matrix4(), scale = new THREE.Vector3();
    const draw = () => {
      if (failed) return;
      raf = requestAnimationFrame(draw);
      if (!visible) {
        if (!ro) resize();
        return;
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
      } catch {
        fail('The robot scene could not be rendered.');
      }
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(startupTimer);
      ro?.disconnect();
      if (!ro) window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', contextLost);
      worker.terminate();
      for (const mesh of meshes) {
        mesh?.geometry.dispose();
        if (mesh?.material instanceof THREE.Material) mesh.material.dispose();
      }
      renderer.dispose();
      canvas.remove();
    };
  }, []);

  return (
    <div ref={mount} style={{ position: 'relative', width: '100%', height: '100%', minHeight: 320, ...style }}>
      {loading && (
        <div className="text-muted" role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          Loading MuJoCo…
        </div>
      )}
    </div>
  );
}
