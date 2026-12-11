import poolImage from '../ws/src/mehmaan_hotel/config/materials/pool.jpg';
import muralImage from '../ws/src/mehmaan_hotel/config/materials/estuary.jpg';
import pavilion from '../ws/src/mehmaan_hotel/config/pavilion.json';
import * as T from 'three';
import { groundFloor, upperGallery, type GroundRoom } from '../phase4b/routes';
import { furnish } from '../phase3/hotel';
import { floors } from '../../lib/hotel/layout';

// Scene coordinates are metres (x, height, -mapY). The reception wing uses the
// same measured geometry as Fleet. Upper floors are architectural previews.
const pitch = floors[1].height;
const cream = '#e8d7b9', stone = '#c3a98a', walnut = '#67422e', brass = '#b98c4f';
const ink = '#344640', sage = '#65847a', linen = '#f5e9d3', clay = '#a96149';

function arcade() {
  const profile = new T.Shape();
  profile.moveTo(-.5, 0);
  profile.lineTo(-.5, 1);
  profile.lineTo(.5, 1);
  profile.lineTo(.5, 0);
  profile.lineTo(.42, 0);
  profile.lineTo(.42, .56);
  profile.bezierCurveTo(.42, .96, -.42, .96, -.42, .56);
  profile.lineTo(-.42, 0);
  profile.closePath();
  return new T.ExtrudeGeometry(profile, { depth: 1, bevelEnabled: false, curveSegments: 20 });
}

export function buildHotel(onTexture:()=>void) {
  const textures=new T.TextureLoader();
  const imageMaterial=(url:string,roughness:number)=>{
    const map=textures.load(url,onTexture);map.colorSpace=T.SRGBColorSpace;
    return new T.MeshStandardMaterial({map,roughness});
  };
  const root = new T.Group();
  const measuredScene = new T.Scene();
  const [lobby, turn, alcove] = groundFloor.floor;
  const [lx, ly, right, top] = lobby;
  const [left, , , end] = turn;
  const [, low, doorWall, high] = alcove;
  const measured = furnish(measuredScene, {
    floor: [lobby, turn, alcove], fixtures: groundFloor.fixtures,
    poses: { ...groundFloor.poses, room102: groundFloor.rooms['102'].handoff },
    wall_vertices: [[lx, ly], [right, ly], [right, low], [doorWall, low], [doorWall, high],
      [right, high], [right, end], [left, end], [left, top], [lx, top]],
  });
  const ground = new T.Group();
  ground.add(...measuredScene.children.slice());
  root.add(ground);
  const levels = [ground, new T.Group(), new T.Group()];
  const site = new T.Group(), roof = new T.Group();
  root.add(levels[1], levels[2], site, roof);
  levels[1].position.y = pitch;
  levels[2].position.y = 2 * pitch;
  roof.position.y = 3 * pitch;
  const fronts = levels.map(level => {
    const facade = new T.Group();
    level.add(facade);
    return facade;
  });
  const geometries = {
    box: new T.BoxGeometry(), round: new T.CylinderGeometry(.5, .5, 1, 24),
    leaf: new T.SphereGeometry(.5, 12, 8), arch: arcade(),
  };
  type Shape = keyof typeof geometries;
  type Piece = { matrix: T.Matrix4; color: T.Color };
  const batches = new Map<T.Object3D, Map<Shape, Piece[]>>();
  const material = new T.MeshStandardMaterial({ roughness: .78 });
  const dummy = new T.Object3D();
  function part(parent: T.Object3D, shape: Shape, x: number, h: number, z: number,
    width: number, height: number, depth: number, color: string, tilt = 0) {
    dummy.position.set(x, h, z);
    dummy.scale.set(width, height, depth);
    dummy.rotation.set(0, 0, tilt);
    dummy.updateMatrix();
    let shapes = batches.get(parent);
    if (!shapes) { shapes = new Map(); batches.set(parent, shapes); }
    const pieces = shapes.get(shape) ?? [];
    pieces.push({ matrix: dummy.matrix.clone(), color: new T.Color(color) });
    shapes.set(shape, pieces);
  }
  const box = (parent: T.Object3D, x: number, h: number, z: number,
    w: number, height: number, depth: number, color: string) =>
    part(parent, 'box', x, h, z, w, height, depth, color);

  // Shared glazing with reflected sky and soft linen folds, including in software WebGL.
  const pane = document.createElement('canvas');
  pane.width = 256; pane.height = 512;
  const glass = pane.getContext('2d')!;
  const sky = glass.createLinearGradient(0, 0, 110, 512);
  for (const [at, color] of [[0, '#cbd4c1'], [.37, '#9ab7ad'], [.63, '#5f837d'], [1, '#385956']] as const)
    sky.addColorStop(at, color);
  glass.fillStyle = sky; glass.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 9; i++) {
    glass.fillStyle = i % 2 ? '#ede1bfba' : '#a79e7ba0';
    glass.fillRect(i * 6, 0, 6, 512);
  }
  glass.fillStyle = '#ffffff24';
  glass.beginPath(); glass.moveTo(162, 0); glass.lineTo(220, 0);
  glass.lineTo(57, 512); glass.lineTo(35, 512); glass.fill();
  const map = new T.CanvasTexture(pane); map.colorSpace = T.SRGBColorSpace;
  const glazing = new T.MeshStandardMaterial({ map, roughness: .34 });
  const glassPlane = new T.PlaneGeometry();
  function windowPane(parent: T.Object3D, x: number, h: number, z: number,
    width: number, height: number, angle = 0) {
    const window = new T.Mesh(glassPlane, glazing);
    window.scale.set(width, height, 1); window.rotation.y = angle;
    window.position.set(x, h, z); parent.add(window);
  }

  function label(parent: T.Object3D, title: string, x: number, h: number, z: number, width: number, compact = false) {
    const canvas = document.createElement('canvas');
    canvas.width = compact ? 312 : 768; canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = ink; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#cfb27e'; ctx.lineWidth = 2; ctx.strokeRect(9, 8, canvas.width - 18, 112);
    ctx.fillStyle = '#f2d5a0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = compact ? 'bold 88px Georgia' : '66px Georgia'; ctx.fillText(title, canvas.width / 2, 67);
    const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace;
    const plaque = new T.Mesh(new T.PlaneGeometry(width, width * canvas.height / canvas.width),
      new T.MeshStandardMaterial({ map, roughness: .6 }));
    plaque.position.set(x, h, z); parent.add(plaque);
  }

  function tree(parent: T.Object3D, x: number, z: number, scale: number) {
    part(parent, 'round', x, .22 * scale, z, .62 * scale, .44 * scale, .62 * scale, clay);
    part(parent, 'round', x, .72 * scale, z, .09 * scale, 1.10 * scale, .09 * scale, walnut);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, radius = i === 8 ? 0 : .22 * scale;
      part(parent, 'leaf', x + Math.cos(a) * radius, (1.25 + i % 3 * .15) * scale,
        z + Math.sin(a) * radius, .52 * scale, .7 * scale, .54 * scale,
        ['#456754', '#728359', '#879367'][i % 3], .35 * Math.cos(a));
    }
  }
  function sofa(parent: T.Object3D, x: number, z: number, fabric: string) {
    box(parent, x, .18, z, 1.34, .25, .67, walnut);
    box(parent, x, .36, z, 1.35, .19, .65, fabric);
    box(parent, x, .58, z - .28, 1.35, .45, .15, fabric);
    for (const side of [-1, 1]) box(parent, x + side * .64, .46, z, .13, .27, .67, fabric);
  }
  // Two room banks share a gallery. The break between the first two south
  // bays keeps the original reception-to-102 turn in its measured coordinates.
  const bays = Object.values(groundFloor.rooms).map(room => room.bay);
  const south = bays.slice(0, 4), north = bays.slice(4);
  const galleryZ = -groundFloor.gallery_y;
  const annotations: { text: string; floor: number; point: T.Vector3 }[] = [];
  const accents = [
    ['#39766f', '#518579', '#79957a', '#356560'],
    ['#a15d49', '#b77652', '#a66e56', '#935944'],
    ['#667d9a', '#667f86', '#627889', '#586e83'],
  ];

  function bedside(parent: T.Group, x: number) {
    box(parent, x, .32, 1.24, .40, .54, .44, walnut);
    part(parent, 'round', x, .64, 1.24, .12, .14, .12, brass);
    part(parent, 'round', x, .81, 1.24, .24, .25, .24, cream);
  }
  function bed(parent: T.Group, x: number, width: number, accent: string) {
    box(parent, x, .21, .63, width, .36, 2.11, walnut);
    box(parent, x, .48, .63, width - .035, .23, 2.06, linen);
    box(parent, x, .61, -.028, width, .035, .59, accent);
    for (const z of [-.22, -.17, .18]) box(parent, x, .635, z, width, .012, .018, brass);
    const count = width > 1.2 ? 2 : 1;
    for (let i = 0; i < count; i++)
      part(parent, 'leaf', x + (i - (count - 1) / 2) * .73, .65, 1.29, .7, .18, .47, linen);
  }
  const suiteDoors:T.Group[]=[];
  function guestRoom(floor: number, index: number, bounds: number[], far: boolean) {
    const room = new T.Group(), facade = new T.Group();
    const x = (bounds[0] + bounds[1]) / 2, width = bounds[1] - bounds[0];
    // Both banks have 4.60 m of depth and open onto the 1.80 m gallery.
    const z = galleryZ + (far ? -3.20 : 3.20);
    room.position.set(x, 0, z); room.rotation.y = far ? Math.PI : 0;
    facade.position.copy(room.position); facade.rotation.copy(room.rotation);
    levels[floor].add(room); fronts[floor].add(facade);
    const number = floors[floor].rooms[index];
    room.name = 'Room ' + number;
    const accent = accents[floor][index % 4];
    annotations.push({ text: number, floor, point: new T.Vector3(x, floor * pitch + .82, z + (far ? .62 : -.62)) });
    box(room, 0, .023, 0, width - .08, .045, 4.51, '#d2b799');
    box(room, -.10, .055, .10, width - .85, .025, 2.89, accent);
    box(room, 0, .72, 1.73, width - .75, 1.33, .13, walnut);
    // The cut plane leaves the walls low enough to see beds and door openings.
    for (const side of [-1, 1]) {
      const edge = side * (width / 2 - .037);
      if (number === '102' && side === -1) {
        // The measured west door is centred at map y=4.10 (local z=-.50).
        box(room, edge, .46, -1.72, .075, .92, 1.11, cream);
        box(room, edge, .46, 1.20, .075, .92, 2.14, cream);
      } else box(room, edge, .46, 0, .075, .92, 4.57, cream);
    }
    box(room, 0, .43, 2.26, width, .86, .09, cream);
    const groundRoom = groundFloor.rooms[String(index + 101) as GroundRoom];
    const entry = (groundRoom.door[0] - x) * (far ? -1 : 1);
    const opening = groundRoom.recess_width_m;
    const left = -width / 2, right = width / 2;
    const upperRoom = upperGallery.rooms[number.slice(1) as keyof typeof upperGallery.rooms];
    const doorX = floor > 0 ? (upperRoom.door[0] - x) * (far ? -1 : 1) : entry;
    const segments = number === '102' ? [[left, right]] :
      [[left, doorX - opening / 2], [doorX + opening / 2, right]];
    for (const [a, b] of segments) {
      box(room, (a + b) / 2, .44, -2.26, b - a, .88, .095, cream);
      box(room, (a + b) / 2, .91, -2.26, b - a, .06, .12, walnut);
    }
    if (number !== '102') {
      const depth = floor === 0 ? (far ? 1 : -1) * (groundRoom.door[1] + z) : (far ? 1 : -1) * (upperRoom.door[1] + z);
      let panel=room,center=doorX,back=depth;
      if(index===4){
        panel=new T.Group();panel.position.set(doorX-opening/2,0,depth);
        room.add(panel);suiteDoors[floor]=panel;center=opening/2;back=0;
      }
      box(panel, center, .72, back, opening, 1.44, .07, walnut);
      box(panel, center, 1.11, back - .04, .48, .22, .025, brass);
      const sign = new T.Group();
      sign.position.set(center, 1.11, back - .057); sign.rotation.y = Math.PI;
      panel.add(sign); label(sign, number, 0, 0, 0, .46, true);
      box(panel, center + .35, .78, back - .051, .062, .18, .035, brass);
      box(panel, center + .30, .78, back - .085, .16, .03, .04, brass);
      box(room, doorX, .054, -2.26, 1.0, .03, .24, brass);
    }
    if (index % 3 === 2) {
      bed(room, -.68, 1.03, accent); bed(room, .68, 1.03, accent); bedside(room, 0);
    } else {
      bed(room, -.22, 1.73, accent); bedside(room, -1.36); bedside(room, .92);
    }
    box(room, -width / 2 + .38, .54, -1.22, .46, .09, 1.16, walnut);
    box(room, -width / 2 + .38, .26, -1.65, .41, .52, .09, walnut);
    part(room, 'round', -width / 2 + .80, .24, -1.17, .44, .43, .44, accent);
    const bathX = width/2 - .42;
    box(room,bathX,.39,-1.24,.66,.71,.45,walnut);
    part(room,'leaf',bathX,.79,-1.24,.47,.15,.33,linen);
    box(room,bathX,.95,-1.40,.035,.24,.035,brass);
    box(room,bathX+.12,1.23,-1.52,.40,.54,.03,'#a2b8b1');
    for (let fold=0;fold<5;fold++) box(room,-width/2+.15+fold*.085,1.18,2.15,.09,1.65,.11,fold%2?linen:stone);
    // Tall windows and fins belong to the exterior shell, below the balcony overhang.
    box(facade, 0, 1.32, 2.30, width, 2.60, .14, cream);
    box(facade, 0, 1.37, 2.39, width - .54, 1.90, .10, walnut);
    const paneWidth = (width - .76) / 2;
    for (const side of [-1, 1]) windowPane(facade, side * (paneWidth + .05) / 2, 1.37, 2.45, paneWidth, 1.76);
    for (let i = 0; i < 5; i++) box(facade, -width / 2 + .19 + i * .12, 1.35, 2.55, .043, 2.29, .21, walnut);
    box(facade, 0, .64, 2.47, width - .62, .035, .04, brass);
  }

  function liftLanding(floor: number) {
    const level = levels[floor], x = -3.43;
    box(level, x, -.06, galleryZ, 3.67, .12, 3.44, stone);
    box(level, x, 1.23, galleryZ - 1.43, 3.29, 2.46, .31, walnut);
    box(level, x, 1.12, galleryZ - 1.22, 1.95, 2.24, .16, brass);
    for (const side of [-1, 1])
      box(level, x + side * .44, 1.05, galleryZ - 1.10, .855, 2.1, .12, '#607670');
    box(level, x + 1.21, .99, galleryZ - 1.19, .16, .34, .06, brass);
    box(level, x + 1.21, 1.02, galleryZ - 1.145, .06, .06, .035, linen);
    box(level, x, .038, galleryZ - .83, 1.83, .035, .23, brass);
    label(level, 'SERVICE LIFT', x, 2.32, galleryZ - 1.24, 1.47);
    // Enclose the stacked lift shaft behind the landing doors.
    box(fronts[floor], x, 1.32, galleryZ - 2.36, 3.32, 2.64, 1.74, stone);
    for (let i = 0; i < 9; i++)
      box(fronts[floor], x - 1.69, 1.32, galleryZ - 3.16 + i * .2, .11, 2.61, .075, walnut);
    annotations.push({ text: 'Service lift', floor, point: new T.Vector3(x, floor * pitch + .55, galleryZ) });
  }

  function balcony(level: T.Group, x: number, width: number, z: number) {
    box(level, x, -.07, z, width, .16, 1.47, cream);
    box(level, x, .79, z + .65, width, .07, .065, walnut);
    for (let i = 0; i < Math.ceil(width / .31); i++)
      box(level, x - width / 2 + i * .31, .40, z + .65, .033, .74, .035, brass);
    box(level, x + width * .25, .23, z + .20, 1.12, .43, .45, cream);
    for (let i = 0; i < 5; i++)
      part(level, 'leaf', x + width * .25 - .43 + i * .21, .49, z + .20, .35, .43, .33, '#68815e');
  }

  // The glazed dining pavilion occupies the strip between the south suites and pool arcade.
  const tones: Record<string,string> = pavilion.palette;
  const modules = pavilion.modules as Record<string, (string | number)[][]>;
  for (const [module, x, y] of pavilion.places) {
    for (const [shape, tone, dx, dy, h, w, d, height] of modules[module]) {
      const geometry = shape === 'sphere' ? 'leaf' : shape === 'cylinder' ? 'round' : 'box';
      part(ground,geometry,Number(x)+Number(dx),Number(h),-Number(y)-Number(dy),
        Number(w),Number(height),Number(d),tones[tone]);
    }
  }
  box(ground,12.04,1.3,-1.16,12.98,2.58,.095,'#596952');
  for(let i=0;i<8;i++)box(ground,5.78+i*1.78,1.30,-1.09,.022,2.55,.024,brass);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4, x=-.66+.48*Math.cos(a),z=-.69-.21*Math.sin(a),h=2.03+.14*Math.sin(a);
    part(ground,'round',x,(h+2.62)/2,z,.011,2.62-h,.011,brass);
    part(ground,'leaf',x,h,z,.15,.23,.15,'#ffdfa3');
  }
  const art=imageMaterial(muralImage.src,.75);
  for(const x of [7.2,13.3]){
    box(ground,x,1.55,-1.07,1.58,.95,.06,brass);
    const print=new T.Mesh(new T.PlaneGeometry(1.52,.89),art);
    print.position.set(x,1.55,-1.024);ground.add(print);
  }
  for (const [title,x,y,h,w] of pavilion.signs)
    label(ground,String(title),Number(x),Number(h),-Number(y),Number(w));
  // The north end is open where the reception turn meets the shared gallery.
  const northEnd = measured.wallGroups.find(w => w.ny === -1 && Math.abs(w.y - end) < .05);
  if (northEnd) northEnd.group.visible = false;
  for (const floor of [0, 1, 2]) {
    const level = levels[floor], facade = fronts[floor];
    box(level, 8.44, -.14, -5.55, 20.36, .23, 13.65, cream);
    box(level, 8.44, -.21, -5.55, 20.42, .036, 13.71, brass);
    box(level, 8.42, .004, galleryZ, 20.29, .024, 1.81, stone);
    box(level, 7.54, .022, galleryZ, 22.04, .016, .80, ink);
    for (const dz of [-.34, .34]) box(level, 7.54, .033, galleryZ + dz, 22.04, .012, .023, brass);
    south.forEach((b, i) => guestRoom(floor, i, b, false));
    north.forEach((b, i) => guestRoom(floor, i + 4, b, true));
    liftLanding(floor);
    const { loading, housekeeping } = (floor === 0 ? groundFloor : upperGallery).poses;
    label(level, `FB-${floor + 1}`, loading[0], .4, -loading[1] - .45, .64);
    label(level, `HK-${floor + 1}`, housekeeping[0], .4, -housekeeping[1] - .45, .64);
    box(level,housekeeping[0],.043,-housekeeping[1],.64,.02,.48,brass);
    if (floor === 0) {
      box(level, 3.97, .013, -5.53, 2.10, .029, .78, stone);
      box(level, 3.97, .034, -5.80, .80, .014, 1.96, ink);
    } else {
      const [dockX,dockY] = upperGallery.poses.dock;
      const [loadX,loadY] = upperGallery.poses.loading;
      box(level,dockX,.045,-dockY,.70,.035,.49,ink);
      box(level,dockX-.55,.23,-dockY,.12,.46,.5,walnut);
      box(level,dockX-.48,.31,-dockY,.018,.05,.30,brass);
      box(level,loadX,.043,-loadY,.64,.02,.48,accents[floor][0]);
      box(level, 4.49, .025, -3.33, 3.19, .04, 4.55, stone);
      sofa(level, 4.45, -4.65, accents[floor][0]);
      part(level, 'round', 4.50, .26, -3.66, .77, .44, .77, walnut);
      tree(level, 5.53, -2.20, .85);
    }
    for (let bay = 0; bay < 5; bay++) {
      const x = .34 + bay * 4.04;
      if (floor === 0) {
        part(facade, 'arch', x, 0, 1.55, 4.04, 2.57, .26, cream);
      } else {
        balcony(level, x, 4.04, 1.18);
        box(facade, x - 1.96, 1.23, 1.65, .16, 2.47, .22, cream);
      }
      const facadeZ = floor === 0 ? 1.34 : .61;
      box(facade, x, 1.28, facadeZ, 4.04, 2.56, .19, walnut);
      for (const dx of [-1.16, 0, 1.16])
        windowPane(facade, x + dx, 1.26, facadeZ + .11, 1.09, 2.04);
      for (let i = 0; i < 4; i++) box(facade, x - 1.95 + i * .076, 1.26, facadeZ + .17, .035, 2.32, .12, brass);
      if (floor > 0) sofa(level, x, -.62, accents[floor][bay % 4]);
    }
    for (const x of [-1.76, 18.66]) {
      const side = x < 0 ? -1 : 1;
      for (const z of [-10.12, -3.60, -.12]) {
        const depth = z === -.12 ? 2.24 : 4.56;
        box(facade, x, 1.27, z, .12, 2.54, depth, cream);
        box(facade, x + side * .09, 1.32, z, .09, 1.71, depth - .42, walnut);
        windowPane(facade, x + side * .145, 1.32, z, depth - .56, 1.58, side * Math.PI / 2);
        box(facade, x + side * .18, 1.32, z, .04, 1.65, .045, brass);
      }
    }
    // Switchback stair beside the service core with an open landing onto the gallery.
    for (let i = 0; i < 9; i++) for (const run of [0, 1]) {
      const height = (i + 1 + 9 * run) * pitch / 18;
      box(level, -4.30 + run * .94, height - .08, -5.70 + (run ? 8 - i : i) * .25, .92, .16, .26, stone);
    }
    box(level, -3.83, pitch / 2 - .08, -3.36, 1.88, .16, .53, cream);
    box(level, -3.36, pitch - .08, -5.97, .94, .16, .34, cream);
  }
  label(fronts[0], 'M E H M A A N', 4.38, 2.38, 1.828, 2.75);

  // The roof terrace steps between garden beds, a pergola and a glazed lantern.
  box(roof, 8.44, -.09, -5.23, 20.65, .22, 14.14, cream);
  box(roof, 8.44, .035, -5.23, 20.44, .04, 13.94, walnut);
  box(roof, 8.44, .072, -5.23, 20.17, .045, 13.67, stone);
  for (const z of [-12.02, 1.45]) {
    box(roof, 8.44, .59, z, 20.09, .07, .07, walnut);
    for (let x = -1.55; x < 18.53; x += .66) box(roof, x, .33, z, .043, .53, .043, brass);
  }
  for (const x of [-1.62, 18.48]) {
    for (const [a, b] of (x < 0 ? [[-12.02, -7.38], [-5.28, 1.45]] : [[-12.02, 1.45]])) {
      box(roof, x, .59, (a + b) / 2, .07, .07, b - a, walnut);
      for (let z = a; z <= b; z += .65) box(roof, x, .33, z, .043, .53, .043, brass);
    }
  }
  box(roof, -3.36, -.07, -6.48, 3.55, .17, 1.57, cream);
  for (const x of [.10, 5.65]) for (const z of [-5.46, -.69]) box(roof, x, .91, z, .14, 1.65, .14, walnut);
  for (let i = 0; i < 22; i++) box(roof, -.16 + i * .29, 1.77, -3.07, .15, .15, 5.34, walnut);
  sofa(roof, 1.57, -3.38, sage); sofa(roof, 4.11, -3.38, sage);
  for (const x of [2.28, 8.5, 15.15]) {
    box(roof, x, .25, -9.73, 4.35, .34, 1.05, cream);
    for (let i = 0; i < 7; i++) part(roof, 'leaf', x - 1.72 + i * .56, .51, -9.73, .78, .64, .79, '#758962');
  }
  box(roof, 12.8, .32, -4.40, 5.15, .45, 2.65, walnut);
  box(roof, 12.8, .57, -4.40, 4.96, .08, 2.45, '#88a5a1');
  for (let i = 0; i < 8; i++) box(roof, 10.38 + i * .685, .63, -4.40, .048, .045, 2.48, brass);
  for (const x of [6.9, 17.31]) tree(roof, x, -.45, 1.02);

  // Bronze arrival canopy, floated off the arcade on two thin columns.
  box(site,4.40,2.63,2.43,4.90,.15,1.47,walnut);
  box(site,4.40,2.62,3.18,4.92,.09,.04,brass);
  for(let i=0;i<18;i++)box(site,2.10+i*.27,2.53,2.43,.055,.08,1.43,brass);
  for(const x of [2.22,6.57])part(site,'round',x,1.31,3.02,.09,2.62,.09,brass);
  label(site,'M E H M A A N',4.40,2.65,3.205,1.62);
  // Garden plinth, tiled terrace, and inset lap pool at the foot of the arcade.
  box(site, 6.64, -.55, -2.24, 27.30, .34, 23.32, ink);
  box(site, 6.64, -.37, -2.24, 27.25, .035, 23.24, brass);
  box(site, 6.64, -.22, -2.24, 27.10, .27, 23.12, '#cbb89d');
  for (let i = 0; i < 15; i++)
    box(site, -6.35 + i * 1.83, -.075, 5.30, .014, .016, 7.75, '#a59986');
  for (let i = 0; i < 5; i++)
    box(site, 6.67, -.075, 1.90 + i * 1.77, 26.95, .016, .015, '#a59986');
  const poolX = 6.08, poolZ = 5.85;
  box(site, poolX, -.043, poolZ, 14.96, .12, 4.40, cream);
  box(site, poolX, .026, poolZ, 14.62, .035, 4.06, '#2a757c');
  const surface=new T.Mesh(new T.PlaneGeometry(14.56,4.00),imageMaterial(poolImage.src,.24));
  surface.name = 'Outdoor pool'; surface.rotation.x = -Math.PI / 2;
  surface.position.set(poolX, .051, poolZ); site.add(surface);
  for (const edge of [-1, 1]) {
    box(site, poolX, .076, poolZ + edge * 2.08, 14.96, .12, .18, cream);
    box(site, poolX + edge * 7.38, .076, poolZ, .18, .12, 4.05, cream);
  }
  for (let i = 0; i < 3; i++)
    box(site, -.91 + i * .35, .057, poolZ, .10, .012, 3.62 - i * .22, '#a2d7ca');
  const rail = new T.MeshStandardMaterial({ color: '#baa985', metalness: .35, roughness: .32 });
  for (const x of [10.46, 11.06]) {
    const bend = new T.Mesh(new T.TorusGeometry(.235, .038, 8, 20, Math.PI), rail);
    bend.rotation.y = Math.PI / 2;
    bend.position.set(x, .43, poolZ + 2.04); site.add(bend);
    for (const dz of [-.235, .235])
      part(site, 'round', x, .25, poolZ + 2.04 + dz, .076, .38, .076, brass);
  }
  for (const x of [-3.90, 15.10, 17.60]) {
    for (const z of [4.72, 7.20]) {
      box(site, x, .12, z, .86, .22, 1.90, walnut);
      box(site, x, .28, z, .80, .12, 1.76, linen);
      box(site, x, .36, z - .53, .81, .06, .47, '#728b7a');
    }
    part(site, 'round', x + .88, 1.00, 5.92, .065, 2.18, .065, walnut);
    const parasol = new T.Mesh(new T.ConeGeometry(1.17, .45, 12),
      new T.MeshStandardMaterial({ color: cream, roughness: .84 }));
    parasol.position.set(x + .88, 2.07, 5.92); site.add(parasol);
  }
  for (const x of [-5.90, 19.40]) for (const z of [-12.64, 1.80, 8.72]) tree(site, x, z, 1.45);
  const bladeVertices:number[]=[];
  for(let i=0;i<15;i++){
    const strip=(k:number,side:number)=>{
      const t=k/15;
      return [t*1.66, .32*Math.sin(t*Math.PI)-.44*t*t-(side ? .09 : 0)*Math.sin(t*Math.PI),
        side*Math.sin(t*Math.PI)*(.15+.065*(k%2))];
    };
    for(const side of [-1,1])
      bladeVertices.push(...strip(i,0),...strip(i+1,0),...strip(i,side),
        ...strip(i,side),...strip(i+1,0),...strip(i+1,side));
  }
  const frond=new T.BufferGeometry();frond.setAttribute('position',new T.Float32BufferAttribute(bladeVertices,3));frond.computeVertexNormals();
  const crowns=new T.InstancedMesh(frond,new T.MeshStandardMaterial({color:'#547b56',side:T.DoubleSide,roughness:.73}),48);
  let blade=0;
  for(const [x,z,h] of [[-2.6,3.8,3.1],[16.7,3.3,3.5],[12.4,8.55,2.95],[-1.2,8.5,3.38]]){
    part(site,'round',x,.22,z,.76,.45,.76,clay);
    part(site,'round',x,h/2,z,.19,h,.19,walnut);
    for(let ring=0;ring<10;ring++)part(site,'round',x,.48+ring*(h-.54)/10,z,.20,.045,.20,stone);
    for(let k=0;k<12;k++){
      dummy.position.set(x,h,z);dummy.rotation.set(0,k*2.40,k%2 ? .32 : .05,'YXZ');
      dummy.scale.setScalar(k%2 ? .86 : 1.08);dummy.updateMatrix();crowns.setMatrixAt(blade++,dummy.matrix);
    }
  }
  site.add(crowns);
  for (const [parent, shapes] of batches) for (const [shape, pieces] of shapes) {
    const mesh = new T.InstancedMesh(geometries[shape], material, pieces.length);
    pieces.forEach(({ matrix, color }, i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, color); });
    parent.add(mesh);
  }
  root.traverse(o => { if (o instanceof T.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root,suiteDoors, levels, fronts, site, roof, measured, pitch, annotations };
}
