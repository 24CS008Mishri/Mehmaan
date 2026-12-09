import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import recordedLayout from './layout.json';

function texture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function furnish(scene: T.Scene, plan = recordedLayout) {
  let seed = 102;
  const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const surface = (color: string, roughness = .72, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const walnut = surface('#ffffff'), stone = surface('#ffffff', .52);
  walnut.map = texture(256, 512, c => {
    c.fillStyle = '#674734'; c.fillRect(0, 0, 256, 512);
    for (let i=0; i<1250; i++) {
      const x = rand()*256, breadth = rand()*12;
      c.strokeStyle = rand()>.45 ? 'rgba(51,28,17,.09)' : 'rgba(160,122,85,.09)';
      c.lineWidth = .4+rand(); c.beginPath(); c.moveTo(x,0);
      c.bezierCurveTo(x+breadth,150,x-breadth,330,x+2,512); c.stroke();
    }
  });
  stone.map = texture(512,512,c => {
    c.fillStyle='#c6bba5'; c.fillRect(0,0,512,512);
    for (let i=0;i<21000;i++) {
      c.fillStyle=rand()>.42?'rgba(255,242,215,.16)':'rgba(69,55,38,.12)';
      c.fillRect(rand()*512,rand()*512,rand()*3+.4,rand()*1.3+.4);
    }
    for (let i=0;i<12;i++) {
      let x=rand()*660-50;
      c.strokeStyle='rgba(103,84,62,.11)'; c.beginPath(); c.moveTo(x,0);
      for(let y=0;y<530;y+=8) { x+=rand()*10-3; c.lineTo(x,y); } c.stroke();
    }
  });
  const ivory=surface('#e5d5b9'), dark=surface('#392e28'), brass=surface('#c69853',.34,.62);
  const green=surface('#244e48',.42), trim=surface('#544b3e'), black=surface('#242b29');
  const milk=new T.MeshStandardMaterial({color:'#fff1c6',emissive:'#ffca83',emissiveIntensity:1.15});
  const boxGeo = new T.BoxGeometry(1,1,1);
  function mesh(parent:T.Object3D,g:T.BufferGeometry,m:T.Material,x:number,y:number,z:number) {
    const o=new T.Mesh(g,m); o.position.set(x,y,z); parent.add(o); return o;
  }
  // Coordinate adapter: map (x,y,height) -> Three (x,height,-y).
  function box(parent:T.Object3D,x:number,y:number,h:number,w:number,d:number,height:number,m:T.Material) {
    const o=mesh(parent,boxGeo,m,x,h,-y); o.scale.set(w,height,d); return o;
  }
  function round(parent:T.Object3D,x:number,y:number,h:number,w:number,d:number,height:number,r:number,m:T.Material) {
    return mesh(parent,new RoundedBoxGeometry(w,height,d,2,r),m,x,h,-y);
  }
  function drum(parent:T.Object3D,x:number,y:number,h:number,r:number,base:number,height:number,m:T.Material) {
    return mesh(parent,new T.CylinderGeometry(r,base,height,24),m,x,h,-y);
  }
  const staticSet=new T.Group(); scene.add(staticSet);
  function sign(text:string, bg:string, fg:string, size=74) {
    const map=texture(768,256,c=>{
      const gradient=c.createLinearGradient(0,0,768,256);
      gradient.addColorStop(0,bg);gradient.addColorStop(.45,text==='102'?'#e0c18b':'#705641');gradient.addColorStop(1,bg);
      c.fillStyle=gradient;c.fillRect(0,0,768,256);c.strokeStyle=fg;c.lineWidth=2;c.strokeRect(13,13,742,230);
      c.fillStyle=fg;
      c.textAlign='center';c.textBaseline='middle';c.font=`${size}px Georgia,serif`;c.fillText(text,384,135);
    });
    return new T.MeshStandardMaterial({map,roughness:.52});
  }
  function board(parent:T.Object3D, x:number,y:number,h:number,w:number,height:number,angle:number,material:T.Material) {
    const o=mesh(parent,new T.PlaneGeometry(w,height),material,x,h,-y); o.rotation.y=angle; return o;
  }
  const plinth=surface('#363c38'), base=surface('#584b3e');
  for(const [x1,y1,x2,y2] of plan.floor) {
    const x=(x1+x2)/2, y=(y1+y2)/2, w=x2-x1, d=y2-y1;
    box(staticSet,x,y,-.19,w+.10,d+.10,.34,plinth);
    box(staticSet,x,y,-.068,w+.12,d+.12,.018,brass);
    box(staticSet,x,y,-.032,w+.10,d+.10,.061,base);
    const nx=Math.ceil(w/.82),ny=Math.ceil(d/.82);
    for(let i=0;i<nx;i++) for(let j=0;j<ny;j++)
      box(staticSet,x1+(i+.5)*w/nx,y1+(j+.5)*d/ny,0,w/nx-.004,d/ny-.004,.014,stone);
  }
  const carpet=surface('#ffffff'), piping=surface('#ae8c56');
  const weave=texture(256,512,c=>{
    c.fillStyle='#384e49';c.fillRect(0,0,256,512);
    for(let i=0;i<19000;i++) {
      c.fillStyle=rand()>.5?'rgba(223,202,156,.16)':'rgba(18,32,32,.22)';
      c.fillRect(rand()*256,rand()*512,2,1);
    }
    c.lineWidth=1.4;c.strokeStyle='rgba(197,170,118,.57)';
    for(let row=-1;row<6;row++) for(let col=-1;col<5;col++) {
      const x=col*64+(row%2)*32, y=row*128;
      c.beginPath();c.moveTo(x,y-36);c.quadraticCurveTo(x+5,y-9,x+18,y);
      c.quadraticCurveTo(x+6,y+9,x,y+36);c.quadraticCurveTo(x-5,y+9,x-18,y);
      c.quadraticCurveTo(x-5,y-9,x,y-36);c.stroke();
    }
  });
  carpet.map=weave;
  function runner(x:number,y:number,w:number,d:number) {
    box(staticSet,x,y,.010,w,d,.006,piping);
    box(staticSet,x,y,.014,w-.04,d-.04,.005,carpet);
  }
  runner(1.775,.01,3.61,.78); runner(3.99,2.065,.82,4.89); runner(4.975,4.12,1.15,.78);
  const wallGroups:{group:T.Group;x:number;y:number;nx:number;ny:number}[]=[];
  const vertices=plan.wall_vertices;
  for(let i=0;i<vertices.length;i++) {
    const [ax,ay]=vertices[i], [bx,by]=vertices[(i+1)%vertices.length];
    const dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy), nx=-dy/len,ny=dx/len;
    const group=new T.Group();scene.add(group);
    const x=(ax+bx)/2-.045*nx,y=(ay+by)/2-.045*ny;
    // Child geometry faces local +Z (interior), local X along the wall.
    group.position.set(x,0,-y); group.rotation.y=Math.atan2(nx,-ny);
    wallGroups.push({group,x,y,nx,ny});
    box(group,0,0,1.08,len,.09,2.16,ivory);
    box(group,0,-.054,.36,len,.024,.72,walnut);
    box(group,0,-.072,.71,len,.022,.024,brass);
    box(group,0,-.06,.06,len,.03,.11,dark);
    box(group,0,-.045,2.12,len,.10,.09,walnut);
    box(group,0,-.10,2.069,len,.016,.016,milk);
    for(let v=.37;v<len;v+=.38) box(group,v-len/2,-.073,.35,.012,.012,.64,dark);
    for(let v=.67;v<len-.15;v+=1.38) {
      if(i===3 || i===8) continue;
      box(group,v-len/2,-.061,1.46,.115,.03,.28,brass);
      box(group,v-len/2,-.108,1.50,.063,.059,.22,milk);
    }
  }
  const [rx,ry]=plan.poses.room102;
  const doorX=plan.floor[2][2]-.085;
  // Door and plaque stay mounted on the east wall of the handoff recess.
  const portal=new T.Group();portal.position.set(doorX,0,-ry);portal.rotation.y=-Math.PI/2;
  scene.add(portal);
  box(portal,0,.02,2.14,1.43,.33,.12,walnut);
  box(portal,0,-.085,2.073,1.28,.035,.012,milk);
  box(portal,0,0,1.02,1.05,.065,2.04,dark);
  box(portal,0,-.045,1.0,.93,.045,1.98,walnut);
  for (const x of [-.44,.44]) box(portal,x,-.073,1.03,.016,.014,1.94,brass);
  for(const h of [.22,.85,1.75]) box(portal,0,-.073,h,.84,.015,.012,trim);
  box(portal,.30,-.082,.93,.048,.045,.21,brass);
  box(portal,.25,-.12,.93,.14,.06,.025,brass);
  const plaque=sign('102','#c5a16a','#2a271f',168);
  box(portal,0,-.081,1.44,.51,.018,.239,dark);
  board(portal,0,-.099,1.44,.48,.22,0,plaque);
  const indicator=surface('#856f50');
  box(portal,0,-.088,1.305,.31,.02,.013,indicator);
  const [cx1,cy1,cx2,cy2]=plan.fixtures.reception_counter;
  const cx=(cx1+cx2)/2, cy=(cy1+cy2)/2;
  round(staticSet,cx,cy,.345,cx2-cx1,cy2-cy1,.68,.035,green);
  for(let x=cx1+.04;x<cx2;x+=.053) box(staticSet,x,cy1,.32,.019,.024,.56,walnut);
  round(staticSet,cx,cy,.705,1.71,.37,.08,.026,stone);
  box(staticSet,cx,cy1-.015,.616,1.58,.025,.017,brass);
  board(staticSet,cx,1.142,1.43,1.58,.47,0,sign('Mehmaan','#584335','#f2d8a7',95));
  drum(staticSet,cx+.43,cy,.76,.07,.09,.046,brass);
  drum(staticSet,cx+.43,cy,.84,.013,.013,.16,brass);
  drum(staticSet,cx+.43,cy,.95,.075,.13,.15,milk);
  const art=texture(480,310,c=>{
    c.fillStyle='#ebd4aa';c.fillRect(0,0,480,310);
    c.fillStyle='#c88550';c.beginPath();c.arc(300,80,44,0,Math.PI*2);c.fill();
    ['#b69973','#809188','#53726a','#34534b'].forEach((color,i)=>{
      c.fillStyle=color;c.beginPath();c.moveTo(0,310);
      for(let x=0;x<=490;x+=5) c.lineTo(x,135+i*37+Math.sin(x/(71-i*5)+i*1.9)*35+Math.sin(x/24+i)*7);
      c.lineTo(490,310);c.fill();
    });
  });
  box(staticSet,1.75,1.16,1.34,1.03,.046,.68,brass);
  board(staticSet,1.75,1.133,1.34,.98,.632,0,new T.MeshStandardMaterial({map:art}));
  const leafMats=['#41664b','#6f8051','#8b935f'].map(c=>surface(c));
  function plant(x:number,y:number,scale:number) {
    const pot=new T.Group();pot.position.set(x,0,-y);pot.scale.setScalar(scale);staticSet.add(pot);
    drum(pot,0,0,.17,.158,.116,.34,ivory); drum(pot,0,0,.33,.15,.15,.025,brass);
    drum(pot,0,0,.349,.14,.14,.012,dark);
    for(let i=0;i<16;i++) {
      const a=i*2.40, r=.10+rand()*.14, h=.45+rand()*.38;
      const leaf=mesh(pot,new T.SphereGeometry(1,8,6),leafMats[i%3],r*Math.cos(a),h,r*Math.sin(a));
      leaf.scale.set(.043,.25,.022);leaf.rotation.z=-.58*Math.cos(a);leaf.rotation.x=.58*Math.sin(a);
      const stem=drum(pot,.5*r*Math.cos(a),-.5*r*Math.sin(a),(h+.34)/2,.006,.006,h-.34,leafMats[0]);
      stem.rotation.copy(leaf.rotation);
    }
  }
  plant(-1.32,.49,.85); plant(3.12,4.86,1.08); plant(doorX-.33,ry-.53,.68);
  const [dockX,dockY]=plan.poses.dock, [loadX,loadY]=plan.poses.loading;
  round(staticSet,dockX,dockY,.03,.65,.48,.05,.035,black);
  box(staticSet,dockX-.26,dockY,.12,.08,.48,.22,green);
  box(staticSet,dockX-.21,dockY,.15,.012,.30,.023,milk);
  for(const side of [-1,1]) box(staticSet,loadX,loadY+side*.25,.022,.64,.014,.009,brass);
  for(const [name,[x1,y1,x2,y2]] of Object.entries(plan.fixtures)) {
    if(name==='reception_counter') continue;
    const h=name==='room_pillar'?.62:.72;
    round(staticSet,(x1+x2)/2,(y1+y2)/2,h/2,x2-x1,y2-y1,h,.018,walnut);
    box(staticSet,(x1+x2)/2,(y1+y2)/2,h,x2-x1+.02,y2-y1+.02,.024,brass);
  }
  const robot=new T.Group(); robot.visible=false;scene.add(robot);
  const wheel=surface('#292e2d'), enamel=surface('#e7e8df',.28,.18);
  const wheels = [-.14,.14].map(y=>{
    const axle=new T.Group(); axle.position.set(.04,.08,-y); robot.add(axle);
    const tire=drum(axle,0,0,0,.08,.08,.035,wheel); tire.rotation.x=Math.PI/2;
    const side=Math.sign(y);
    const hub=drum(axle,0,side*.018,0,.045,.045,.004,brass);hub.rotation.x=Math.PI/2;
    box(axle,0,side*.021,0,.062,.003,.006,black);
    return axle;
  });
  round(robot,0,0,.116,.36,.286,.138,.045,enamel);
  round(robot,0,0,.174,.348,.273,.018,.009,brass);
  round(robot,0,0,.217,.336,.253,.086,.024,enamel);
  drum(robot,0,0,.376,.028,.028,.17,black);
  round(robot,0,0,.577,.35,.252,.26,.028,enamel);
  box(robot,0,0,.715,.346,.25,.024,black);
  for(const side of [-1,1]){
    box(robot,0,side*.122,.858,.346,.012,.276,enamel);
    box(robot,side*.167,0,.858,.012,.232,.276,enamel);
  }
  const badge=sign('M','#25473f','#f7d998',176);
  for(const side of [-1,1]){
    board(robot,0,side*.128,.585,.105,.038,side===1?Math.PI:0,badge);
  }
  const statusLight=surface('#9be0cc',.28,.22);
  statusLight.emissiveIntensity=.85;
  for(const side of [-1,1]) box(robot,0,side*.13,.698,.28,.006,.009,statusLight);
  const screen=texture(320,120,()=>{});
  const face=new T.MeshStandardMaterial({map:screen,emissiveMap:screen,emissive:'#ffffff',emissiveIntensity:.45});
  board(robot,.177,0,.61,.175,.067,Math.PI/2,face);
  drum(robot,0,0,.355,.026,.026,.022,black);
  let lastDisplay='';
  function display(text:string, color:string){
    if(lastDisplay===text+color)return;
    lastDisplay=text+color;
    statusLight.color.set(color);statusLight.emissive.set(color);
    const ctx=(screen.image as HTMLCanvasElement).getContext('2d')!;
    ctx.fillStyle='#102424';ctx.fillRect(0,0,320,120);
    ctx.fillStyle=color;ctx.fillRect(12,15,5,87);
    ctx.font='22px sans-serif';ctx.fillText('M E H M A A N',31,43);
    ctx.fillStyle='#fff5da';ctx.font='bold 36px sans-serif';ctx.fillText(text,29,92,280);
    screen.needsUpdate=true;
  }
  box(robot,-.183,0,.129,.012,.117,.023,black);
  for(const side of [-1,1])box(robot,-.19,side*.041,.13,.004,.020,.006,milk);
  const hinge=new T.Group();robot.add(hinge);hinge.position.set(-.16,1.011,0);
  round(hinge,.16,0,0,.33,.254,.022,.01,brass);
  round(hinge,.16,0,.013,.294,.219,.012,.006,ivory);
  box(robot,.179,0,.132,.009,.125,.029,black);
  for(const side of [-1,1]) box(robot,.185,side*.037,.136,.006,.024,.007,milk);
  // Batch the static pieces by material within each independently cuttable wall.
  const originals=new Set<T.BufferGeometry>();
  function batch(group:T.Group) {
    group.updateWorldMatrix(true,true);
    const inv=group.matrixWorld.clone().invert(), buckets=new Map<T.Material,T.BufferGeometry[]>();
    group.traverse(o=>{
      if(!(o instanceof T.Mesh)) return;
      const list=buckets.get(o.material) ?? [];
      const g=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone();
      g.applyMatrix4(inv.clone().multiply(o.matrixWorld)); list.push(g); buckets.set(o.material,list);
      originals.add(o.geometry);
    });
    group.clear();
    for(const [mat,list] of buckets) {
      const merged=mergeGeometries(list);
      if(merged) group.add(new T.Mesh(merged,mat));
      list.forEach(g=>g.dispose());
    }
  }
  batch(staticSet);wallGroups.forEach(w=>batch(w.group));batch(portal);
  // Robot shares the unit box with the static model; dispose its live geometry at teardown.
  originals.delete(boxGeo);originals.forEach(g=>g.dispose());
  return { robot,wheels,display,statusLight,hinge,indicator,plaque,wallGroups,portal,doorX,rx,ry };
}
