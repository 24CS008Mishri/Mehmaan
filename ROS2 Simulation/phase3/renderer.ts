import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import plan from './layout.json';
import { furnish } from './hotel';
import type { CameraMode, Snapshot } from './types';

type Frame = Pick<Snapshot, 'link' | 'robot'> & { order: { mission: string | null; stage: string } | null };

export function createViewer(host: HTMLElement, role: Snapshot['role']) {
  const renderer=new T.WebGLRenderer({ antialias:true,alpha:true,powerPreference:'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.55));
  renderer.toneMapping=T.ACESFilmicToneMapping; renderer.toneMappingExposure=.92;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label','Interactive ground-floor hotel model');
  host.append(renderer.domElement);
  const scene=new T.Scene();
  const pmrem=new T.PMREMGenerator(renderer), studio=new RoomEnvironment();
  const environment=pmrem.fromScene(studio,.045,.1,100,{size:32});
  scene.environment=environment.texture;scene.environmentIntensity=.38;studio.dispose();pmrem.dispose();
  scene.add(new T.HemisphereLight(0xffedd5,0x6a756b,.91));
  const sun=new T.DirectionalLight(0xffe0b0,2.1);sun.position.set(-3,8,3);
  sun.target.position.set(2,0,-1.5);scene.add(sun,sun.target);
  sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-6,right:6,top:6,bottom:-6,far:24});sun.shadow.normalBias=.018;
  const model=furnish(scene);
  scene.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true;}});
  for(const [x,y] of [[-.6,.65],[3.3,.3],[5.27,4.23]]){
    const light=new T.PointLight(0xffbf7a,5,3.4,2);
    light.position.set(x,1.85,-y);scene.add(light);
  }
  const shadow=new T.Mesh(new T.PlaneGeometry(42,42),new T.ShadowMaterial({opacity:.17}));
  shadow.rotation.x=-Math.PI/2;shadow.position.set(2,-.42,-2);shadow.receiveShadow=true;scene.add(shadow);
  const camera=new T.PerspectiveCamera(39,1,.025,65);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enablePan=false;controls.minDistance=.85;controls.maxDistance=23;
  controls.minPolarAngle=.14;controls.maxPolarAngle=Math.PI*.488;
  const still=window.matchMedia('(prefers-reduced-motion: reduce)');
  let mode:CameraMode=role==='staff'?'overview':'door', latest:Frame|null=null, signature='', lastSequence=-1;
  let reacquire=true, moving=false, t0=0, previousYaw=0, nextYaw=0, previousLid=0, nextLid=0, expiry=0;
  const start=new T.Vector3(), end=new T.Vector3(), target=new T.Vector3();
  let frame=0, dirty=true, destroyed=false;
  const aim=(point:T.Vector3,offset:T.Vector3)=>{
    controls.target.copy(point);camera.position.copy(point).add(offset);controls.update();dirty=true;
  };
  function frameCamera() {
    const narrow=camera.aspect<.95;
    if(mode==='overview'){
      // Fit the actual footprint and cutaway heights on portrait and landscape screens.
      const focus=new T.Vector3(2.24,.65,-1.90);
      const axis=new T.Vector3(narrow?-4:.6,7.4,9.1).normalize();
      let distance=11;
      const corners=plan.wall_vertices.flatMap(([x,y])=>[-.4,1.8].map(h=>new T.Vector3(x,h,-y)));
      for(let i=0;i<6;i++){
        aim(focus,axis.clone().multiplyScalar(distance));camera.updateMatrixWorld();
        const points=corners.map(v=>v.clone().project(camera));
        const xs=points.map(v=>v.x),ys=points.map(v=>v.y);
        const l=Math.min(...xs),r=Math.max(...xs),b=Math.min(...ys),t=Math.max(...ys);
        const half=distance*Math.tan(T.MathUtils.degToRad(camera.fov)/2);
        focus.addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld,0),(l+r)*.5*half*camera.aspect);
        focus.addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld,1),(b+t)*.5*half);
        distance*=Math.max((r-l)/1.79,(t-b)/1.71);
      }
      aim(focus,axis.multiplyScalar(distance));
    } else if(mode==='door'){
      aim(new T.Vector3(model.doorX-.35, .81,-model.ry),
        new T.Vector3(narrow?-3.13:-3.12,.24,narrow?.20:.55));
    } else if(model.robot.visible) {
      aim(model.robot.position.clone().add(new T.Vector3(0,.19,0)),new T.Vector3(-1.24,.93,1.09));
    }
  }
  function resize(){
    const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();frameCamera();
  }
  const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(host);resize();
  controls.addEventListener('change',()=>{dirty=true;});
  function cameraMode(next:CameraMode){mode=next;frameCamera();}
  function update(s:Frame){
    latest=s;
    const key=s.order?.mission??'';
    const same=key===signature;signature=key;
    const active=Boolean(s.robot);
    if(!same || !active) {lastSequence=-1;moving=false;}
    if(!active && !(s.link==='offline' && same && s.order?.mission && s.order.stage!=='docked')) {
      model.robot.visible=false;
      if(mode==='follow') cameraMode(role==='staff'?'overview':'door');
    }
    const arrived=s.order?.stage==='collection', lit=Boolean(s.order && s.order.stage!=='docked');
    const color=arrived?'#7cf0ba':lit?'#ffc16c':'#725536';
    model.indicator.color.set(color);model.indicator.emissive.set(color);model.indicator.emissiveIntensity=lit?1.5:.04;
    model.plaque.color.set(arrived?'#aedfbc':lit?'#fff0c8':'#d2c2a2');
    model.plaque.emissive.set(arrived?'#6b9e7a':lit?'#c79d58':'#000000');
    model.plaque.emissiveMap=model.plaque.map;model.plaque.emissiveIntensity=.22;
    const sample=s.robot;
    if(!sample || s.link!=='ready' || sample.ageMs>=3500){reacquire=true;moving=false;dirty=true;return;}
    expiry=performance.now()+3500-sample.ageMs;
    if(sample.sequence===lastSequence) return;
    const first=reacquire || !model.robot.visible || lastSequence<0 || !same || sample.sequence<lastSequence;
    reacquire=false;lastSequence=sample.sequence;
    start.copy(model.robot.position);end.set(sample.pose[0],.018,-sample.pose[1]);
    previousYaw=model.robot.rotation.y;nextYaw=sample.pose[2];
    previousLid=model.hinge.rotation.z;nextLid=sample.lid;
    model.robot.visible=true;
    if(first || still.matches || start.distanceToSquared(end)<.000001 && Math.abs(previousYaw-nextYaw)<.002 && Math.abs(previousLid-nextLid)<.002){
      model.robot.position.copy(end);model.robot.rotation.y=nextYaw;model.hinge.rotation.z=nextLid;
      moving=false;
    }else{t0=performance.now();moving=true;}
    dirty=true;
  }
  function draw(now:number){
    if(destroyed)return;
    frame=requestAnimationFrame(draw);
    if(moving && now<expiry && latest?.link==='ready'){
      const t=Math.min(1,(now-t0)/200);
      model.robot.position.lerpVectors(start,end,t);
      model.robot.rotation.y=previousYaw+t*Math.atan2(Math.sin(nextYaw-previousYaw),Math.cos(nextYaw-previousYaw));
      model.hinge.rotation.z=T.MathUtils.lerp(previousLid,nextLid,t);moving=t<1;dirty=true;
    }else moving=false;
    if(!dirty)return;
    if(mode==='follow' && model.robot.visible){
      target.copy(model.robot.position);target.y+=.19;camera.position.add(target.clone().sub(controls.target));controls.target.copy(target);
    }
    for(const wall of model.wallGroups){
      const inside=(camera.position.x-wall.x)*wall.nx+(-camera.position.z-wall.y)*wall.ny;
      wall.group.scale.y=inside<0?.038:mode==='overview'?.82:1;
    }
    model.portal.scale.y=mode==='overview'?.82:1;
    model.portal.visible=camera.position.x<model.doorX+.18;
    controls.update();renderer.render(scene,camera);dirty=false;
    const c=renderer.domElement;
    c.dataset.camera=mode;c.dataset.sequence=String(lastSequence);
    c.dataset.pose=model.robot.visible?[model.robot.position.x,-model.robot.position.z,model.robot.rotation.y,model.hinge.rotation.z].map(v=>v.toFixed(4)).join(','):'';
  }
  frame=requestAnimationFrame(draw);
  return {update,cameraMode,dispose(){
    destroyed=true;cancelAnimationFrame(frame);resizeObserver.disconnect();controls.dispose();
    const materials=new Set<T.Material>(), geometries=new Set<T.BufferGeometry>();
    scene.traverse(o=>{if(o instanceof T.Mesh){geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}});
    materials.forEach(m=>{if(m instanceof T.MeshStandardMaterial)m.map?.dispose();m.dispose();});
    geometries.forEach(g=>g.dispose());environment.dispose();sun.shadow.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
  }};
}
