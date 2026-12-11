import {journeyScene} from '../release1/journey';
import type {Snapshot} from '../phase3/types';
import {hotelLife} from '../phase5b/people';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { doorForRoom, type DeliveryRoom } from '../phase4b/routes';
import { buildHotel } from './building';
import { floors, isRoom, type Room } from '../../lib/hotel/layout';

export type View = 'exterior' | 'ground' | 'first' | 'second';
const sections = Object.fromEntries([['exterior', -1], ...floors.map(floor => [floor.id, floor.index])]) as Record<View, number>;

export function mountHotel(host: HTMLElement, selectRoom?: (room: Room) => void) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const canvas = renderer.domElement;
  canvas.setAttribute('role', 'img');
  host.append(canvas);
  const scene = new T.Scene();
  const hotel = buildHotel(schedule);
  const life=hotelLife(hotel.root,hotel.pitch,hotel.suiteDoors);
  const journey=journeyScene(host,hotel.levels,hotel.pitch,schedule);
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const animation=window.setInterval(()=>{
    if(!document.hidden && host.getBoundingClientRect().bottom>0 && host.getBoundingClientRect().top<innerHeight && !reduced.matches)schedule();
  },125);
  const labels = document.createElement('div');
  labels.setAttribute('role', 'list');
  labels.setAttribute('aria-label', 'Floor plan labels');
  labels.dataset.floorLabels = '';
  host.append(labels);
  const robotPin = document.createElement('span');
  robotPin.dataset.robotPin = '';
  robotPin.textContent = 'Robot 1';
  robotPin.hidden = true;
  host.append(robotPin);
  const markers = hotel.annotations.map(anchor => {
    const element = document.createElement('span');
    element.setAttribute('role', 'listitem');
    element.textContent = anchor.text;
    const room = anchor.text;
    if (selectRoom && isRoom(room)) {
      element.dataset.selectableRoom = room;
      element.tabIndex = 0;
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', 'Inspect room ' + room);
      element.onclick = () => selectRoom(room);
      element.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectRoom(room); }
      };
    }
    if (anchor.text === 'Service lift') element.dataset.lift = '';
    labels.append(element);
    return { ...anchor, element };
  });
  const projected = new T.Vector3();
  scene.add(hotel.root, new T.HemisphereLight(0xffeed9, 0x9eaaa5, 1.95));
  const light = new T.DirectionalLight(0xffe3bc, 3.15);
  light.position.set(-2, 24, 12); light.target.position.set(6, 2, -3);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, far: 65 });
  light.shadow.normalBias = .023; light.shadow.radius = 3;
  scene.add(light, light.target);
  const shadow = new T.Mesh(new T.PlaneGeometry(80, 80), new T.ShadowMaterial({ opacity: .18 }));
  shadow.rotation.x = -Math.PI / 2; shadow.receiveShadow = true; shadow.position.y = -.7;
  scene.add(shadow);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 100);
  const lens=new T.PerspectiveCamera(66,1,.035,110);
  let onboard=false, shot: string | undefined;
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false; controls.minZoom = .70; controls.maxZoom = 3.6;
  controls.minPolarAngle = .08; controls.maxPolarAngle = Math.PI * .48;
  let view: View = 'exterior', frame = 0;
  let following = false, disposed = false, doorView = false, manual = false;
  const overview = { position: new T.Vector3(), target: new T.Vector3(), zoom: 1 };
  const focusRobot = new T.Vector3();
  let tween: { pos: T.Vector3; target: T.Vector3; zoom?: number } | null = null;
  let lastFrame='', lastStage='', departurePulseAt=0, inEncounter=false;

  function draw() {
    frame = 0;
    const { measured } = hotel;
    if(shot){
      lens.position.copy(camera.position);lens.lookAt(controls.target);
      lens.fov=T.MathUtils.radToDeg(2*Math.atan(camera.top/(camera.zoom*camera.position.distanceTo(controls.target))));
      lens.updateProjectionMatrix();
    }
    const activeCamera=onboard || shot ? lens : camera;
    for (const wall of measured.wallGroups) {
      const inside = (activeCamera.position.x - wall.x) * wall.nx + (-activeCamera.position.z - wall.y) * wall.ny;
      wall.group.scale.y = view === 'ground' && !onboard && inside < 0 ? .05 : 1;
    }
    measured.portal.visible = onboard || view !== 'ground' || camera.position.x < measured.doorX + .18;
    if (tween) {
      if (reduced.matches) {
        camera.position.copy(tween.pos); controls.target.copy(tween.target);
        if (tween.zoom != null) { camera.zoom = tween.zoom; camera.updateProjectionMatrix(); }
        tween = null;
      } else {
        camera.position.lerp(tween.pos, .16); controls.target.lerp(tween.target, .16);
        if (tween.zoom != null) { camera.zoom = T.MathUtils.lerp(camera.zoom, tween.zoom, .16); camera.updateProjectionMatrix(); }
        if (camera.position.distanceToSquared(tween.pos) < .002 && controls.target.distanceToSquared(tween.target) < .002) {
          camera.position.copy(tween.pos); controls.target.copy(tween.target);
          if (tween.zoom != null) { camera.zoom = tween.zoom; camera.updateProjectionMatrix(); }
          tween = null;
        } else schedule();
      }
      controls.update();
    }
    const pulseAge = performance.now() - departurePulseAt;
    const ledBoost = !reduced.matches && departurePulseAt && pulseAge >= 0 && pulseAge < 1200 ? 1 - pulseAge / 1200 : 0;
    measured.statusLight.emissiveIntensity = .85 + ledBoost * 1.35;
    if (ledBoost > 0) schedule();
    life.render(sections[view],reduced.matches?0:performance.now()/1000);
    journey.draw(sections[view],activeCamera,reduced.matches);
    renderer.render(scene, activeCamera);
    labels.hidden = view === 'exterior' || onboard || !!shot;
    for (const { floor, point, element } of markers) {
      element.hidden = floor !== sections[view];
      if (element.hidden) continue;
      projected.copy(point).project(camera);
      element.style.left = (50 + projected.x * 50) + '%';
      element.style.top = (50 - projected.y * 50) + '%';
    }
    canvas.dataset.view = view;
    canvas.dataset.camera = onboard ? 'onboard' : shot ?? (following ? 'follow' : doorView ? 'door' : 'overview');
    const { robot, hinge } = measured;
    const replay = view !== 'exterior' && robot.visible && robot.parent === hotel.levels[sections[view]];
    canvas.dataset.pose = replay ? [robot.position.x, -robot.position.z, robot.rotation.y, hinge.rotation.z]
      .map(n => n.toFixed(4)).join(',') : '';
    robotPin.hidden = !replay || following || onboard;
    if (!robotPin.hidden) {
      robot.getWorldPosition(projected); projected.y += 1.12; projected.project(camera);
      robotPin.style.left = (50 + projected.x * 50) + '%';
      robotPin.style.top = (50 - projected.y * 50) + '%';
    }
  }
  function schedule() { if (!disposed && !frame) frame = requestAnimationFrame(draw); }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    const half = shot ? Math.max(shot==='pool'?4.2:2.15,(shot==='pool'?8:3.8)/aspect) : following || doorView ? Math.max(1.18, 1.62 / aspect) :
      view === 'exterior' ? Math.max(12.2, 18.6 / aspect) : Math.max(8.75, 13.35 / aspect);
    lens.aspect=aspect;lens.updateProjectionMatrix();
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false); schedule();
  }
  function select(next: View) {
    onboard=false; controls.enabled=true;shot=undefined;manual=false;tween=null;
    view = next;
    doorView = false;
    following = false;
    const floor = sections[view], exterior = floor < 0;
    hotel.levels.forEach((level, i) => { level.visible = exterior || floor === i; });
    hotel.fronts.forEach(front => { front.visible = exterior; });
    hotel.site.visible = exterior;
    hotel.roof.visible = exterior;
    shadow.position.y = floor > 0 ? floor * hotel.pitch - .24 : -.7;
    const focus = exterior ? new T.Vector3(6.65, 2.58, -2.17) :
      new T.Vector3(6.77, floor * hotel.pitch + .60, -5.38);
    controls.target.copy(focus);
    camera.position.copy(focus).add(exterior ? new T.Vector3(12, 14, 29) : new T.Vector3(.95, 29, 11));
    camera.zoom = 1;
    canvas.setAttribute('aria-label', 'Three-dimensional hotel model, ' + view + ' view');
    controls.update(); resize();
  }
  function highlight(room?: string) {
    for (const marker of markers) {
      marker.element.toggleAttribute('data-destination', marker.text === room);
    }
    canvas.dataset.destination = room ?? '';
  }
  function focusDoor(room: DeliveryRoom) {
    const [x,y,yaw] = doorForRoom(room);
    onboard=false; controls.enabled=true;shot=undefined;following = false; doorView = true; manual=false;
    const target=new T.Vector3(x - .30*Math.cos(yaw), sections[view]*hotel.pitch+.63, -y + .30*Math.sin(yaw));
    const pos=target.clone().add(new T.Vector3(-3.3*Math.cos(yaw)+.67*Math.sin(yaw), 2.65, 3.3*Math.sin(yaw)+.67*Math.cos(yaw)));
    if(reduced.matches){controls.target.copy(target);camera.position.copy(pos);camera.zoom=1;controls.update();}
    else tween={pos,target,zoom:1};
    resize();
  }
  function compose(name:'pool'|'reception'|'dining'){
    select(name==='pool'?'exterior':'ground');shot=name;
    if(name==='pool'){controls.target.set(6,.50,4.1); camera.position.set(-4,5.5,17);}
    else if(name==='reception'){controls.target.set(-.50,.84,-.84);camera.position.set(2.35,2.37,2.32);}
    else {controls.target.set(11.8,.88,-.15);camera.position.set(8.1,3.7,3.1);}
    controls.update();resize();
  }
  function updateLens(){
    const r=hotel.measured.robot, eye=new T.Vector3(.196,.91,0), ahead=new T.Vector3(3,.83,0);
    lens.position.copy(r.localToWorld(eye));lens.lookAt(r.localToWorld(ahead));
  }
  function firstPerson(){
    if(view==='exterior'||!hotel.measured.robot.visible)return;
    lens.fov=66;lens.updateProjectionMatrix();onboard=true;following=false;doorView=false;shot=undefined;controls.enabled=false;updateLens();schedule();
  }
  function followOffset(stage?: string, encounter?: boolean) {
    if (stage === 'load' || stage === 'departing' || stage === 'collection' || stage === 'securing')
      return new T.Vector3(-2.6, 3.2, 2.8);
    if (encounter) return new T.Vector3(-3.3, 3.9, 3.3);
    return new T.Vector3(-4, 4.8, 3.8);
  }
  function followRobot(follow: boolean) {
    onboard=false; controls.enabled=true;shot=undefined;manual=false;
    schedule();
    if (disposed || following === follow || view === 'exterior') return;
    following = follow;
    if (follow) {
      overview.position.copy(camera.position); overview.target.copy(controls.target); overview.zoom = camera.zoom;
      const target=new T.Vector3(); hotel.measured.robot.getWorldPosition(target); target.y += .61;
      const pos=target.clone().add(followOffset(lastStage, inEncounter));
      if (reduced.matches) { controls.target.copy(target); camera.position.copy(pos); camera.zoom = 1; }
      else tween = { pos, target, zoom: 1 };
    } else {
      if (reduced.matches) { camera.position.copy(overview.position); controls.target.copy(overview.target); camera.zoom = overview.zoom; }
      else tween = { pos: overview.position.clone(), target: overview.target.clone(), zoom: overview.zoom };
    }
    controls.update(); resize();
  }
  function showSample(sample: { pose: number[]; lid: number; stage?: string; destination?:string; battery?:number; encounter?:boolean }) {
    const { robot, hinge } = hotel.measured;
    const [x, y, yaw] = sample.pose;
    const level = sections[view];
    if (level < 0) return;
    // Ignore sub-millimetre sensor jitter when parked; camera input still redraws immediately.
    const key=[level,x.toFixed(3),y.toFixed(3),yaw.toFixed(3),sample.lid.toFixed(3),sample.stage,
      sample.destination,sample.battery==null?'':Math.round(sample.battery)].join('/');
    if(robot.visible && lastFrame===key)return;
    lastFrame=key;
    if (robot.parent !== hotel.levels[level]) hotel.levels[level].add(robot);
    robotPin.textContent = 'Robot ' + (level + 1);
    if(robot.visible){
      const travel=(x-robot.position.x)*Math.cos(yaw)+(y+robot.position.z)*Math.sin(yaw);
      const turn=Math.atan2(Math.sin(yaw-robot.rotation.y),Math.cos(yaw-robot.rotation.y));
      if(Math.abs(travel)<.8) hotel.measured.wheels.forEach((w,i)=>{w.rotation.z-=(travel+(i===0?1:-1)*turn*.14)/.08;});
    }
    const stage=sample.stage ?? '';
    const encounter=Boolean(sample.encounter);
    if (stage !== lastStage) {
      if (stage === 'departing' || (stage === 'outbound' && lastStage !== 'departing')) departurePulseAt = performance.now();
      lastStage = stage; manual = false;
    }
    if (encounter !== inEncounter) { inEncounter = encounter; if (encounter) manual = false; }
    const waiting=stage==='collection'||stage==='load';
    const badge=sample.destination?'Room '+sample.destination:stage==='docked'?'Docked':'In service';
    hotel.measured.display(badge+(sample.battery==null?'':' · '+Math.round(sample.battery)+'%'),
      stage==='recovery'?'#ffa875':waiting?'#f1d181':stage==='docked'?'#86e3b2':'#80dbed');
    robot.visible = true; robot.position.set(x, .018, -y);
    robot.rotation.y = yaw; hinge.rotation.z = sample.lid;
    if(onboard)updateLens();
    if (following && !manual) {
      robot.getWorldPosition(focusRobot); focusRobot.y += .61;
      const desiredPos = focusRobot.clone().add(followOffset(stage, encounter));
      if (reduced.matches) {
        camera.position.add(focusRobot.clone().sub(controls.target)); controls.target.copy(focusRobot);
      } else {
        tween = { pos: desiredPos, target: focusRobot.clone() };
      }
      controls.update();
    }
    schedule();
  }
  function endReplay() {
    followRobot(false);
    hotel.measured.robot.visible = false;
    schedule();
  }
  controls.addEventListener('start', () => { tween = null; manual = true; });
  controls.addEventListener('change', schedule);
  const observer = new ResizeObserver(resize); observer.observe(host);
  select(view);
  return { activity(data:Snapshot){life.update(data);journey.update(data.journeys??[]);schedule();},select, compose, firstPerson, highlight, focusDoor, showSample, followRobot, endReplay,
    roomStatus(status?: Readonly<Partial<Record<Room, string>>>) {
      for (const marker of markers) {
        if (!isRoom(marker.text) || !marker.element.dataset.selectableRoom) continue;
        const value = status?.[marker.text];
        if (value) marker.element.dataset.roomStatus = value;
        else delete marker.element.dataset.roomStatus;
        marker.element.title = value ? `Room ${marker.text} · ${value}` : '';
      }
    }, dispose() {
    journey.dispose();disposed = true;window.clearInterval(animation);
    observer.disconnect(); controls.dispose(); cancelAnimationFrame(frame);
    const materials = new Set<T.Material>(), geometry = new Set<T.BufferGeometry>();
    scene.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      geometry.add(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
      if (o instanceof T.InstancedMesh) o.dispose();
    });
    for (const mat of materials) { if (mat instanceof T.MeshStandardMaterial) mat.map?.dispose(); mat.dispose(); }
    geometry.forEach(g => g.dispose()); light.shadow.dispose();
    renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); labels.remove(); robotPin.remove();
  } };
}
