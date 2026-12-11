import * as T from 'three';
import type {Snapshot} from '../phase3/types';
import {doorForRoom, hasDeliveryRoute, groundFloor, upperGallery} from '../phase4b/routes';

type Role='visitor'|'desk'|'chef'|'server'|'linen'|'seated'|'resident'|'porter'|'loader';
type Person={role:Role;x:number;y:number;yaw:number;floor:number;seed:number;swatch:string;job?:boolean};

// One batch per primitive for the entire cast. Map XY is converted to Three.js at the root.
export function hotelLife(parent:T.Object3D,pitch:number,suiteDoors:T.Group[]){
  const material=new T.MeshStandardMaterial({roughness:.81});
  const round=new T.InstancedMesh(new T.SphereGeometry(1,10,8),material,800);
  const square=new T.InstancedMesh(new T.BoxGeometry(2,2,2),material,250);
  for(const mesh of [round,square]){mesh.frustumCulled=false;mesh.count=0;parent.add(mesh);}
  const frame=new T.Object3D(),part=new T.Object3D(),matrix=new T.Matrix4(),color=new T.Color();
  const cast:Person[]=[];
  function add(role:Role,x:number,y:number,yaw:number,floor:number,swatch:string,job=false){
    cast.push({role,x,y,yaw,floor,swatch,job,seed:cast.length*2.399+1});
  }
  add('desk',-.8,1.44,-1.57,0,'#294840');
  add('visitor',-.6,1.98,-1.57,0,'#c5986f');
  add('seated',6.67,.70,-1.57,0,'#bc7861');
  add('visitor',7.48,.05,2.6,0,'#4b626b');
  add('chef',15.18,.26,1.57,0,'#eee7d6');
  add('linen',17.42,.42,1.57,0,'#98b4a7');
  add('server',10.1,-.65,0,0,'#32534c');
  add('seated',11.08,.70,-1.57,0,'#cba87d');
  add('seated',-3.90,-4.72,-1.57,-1,'#e4c49c');
  add('visitor',15.55,-7.7,.5,-1,'#63878b');
  for(let floor=0;floor<3;floor++){
    add('linen',16.45,10.34,-1.3,floor,'#98b4a7');
    add('resident',-.82,8.91,.6,floor,'#876757');
    add('loader',0,0,0,floor,'#2e554c',true);
    add('resident',0,0,0,floor,'#9e6952',true);
  }
  let live:Snapshot|undefined,liveView=false,lastUpdate=0;
  function update(data:Snapshot){liveView=true;live=data;lastUpdate=performance.now();}
  function render(floor:number,t:number){
    round.count=0;square.count=0;
    function shape(mesh:T.InstancedMesh,x:number,y:number,z:number,w:number,h:number,d:number,c:string,tilt=0){
      part.position.set(x,y,z);part.rotation.set(tilt,0,0);part.scale.set(w,h,d);part.updateMatrix();
      mesh.setMatrixAt(mesh.count,matrix.multiplyMatrices(frame.matrix,part.matrix));
      mesh.setColorAt(mesh.count++,color.set(c));
    }
    const fresh=liveView && live?.link==='ready' && performance.now()-lastUpdate<1500;
    const active=live?.fleet?.find(r=>r.id===live?.floorRobot)?.active;
    const stage=active?.stage ?? live?.order?.stage,room=active?.room ?? live?.destination;
    const drawPerson=(p:Person,moving=false)=>{
      let {x,y,yaw}=p;
      const pace=t*(.74+(p.seed%1)*.34)+p.seed,beat=Math.sin(pace*5.4);
      let reaching=false;
      if(p.job){
        if(!fresh||!live?.robot||!room||!hasDeliveryRoute(room)||Number(room[0])!==floor+1)return;
        if(p.role==='loader'){
          if(!['load','departing'].includes(stage??'') || (stage==='load' && live.robot.lid<1))return;
          const poses=(floor===0?groundFloor:upperGallery).poses;
          const [lx,ly]= (active?.pickup ?? live.order?.pickup) === 'housekeeping' ? poses.housekeeping : poses.loading;
          x=lx;y=ly+.55;yaw=-Math.PI/2;reaching=stage==='departing';
        }else{
          if(!['collection','securing','returning'].includes(stage??''))return;
          const [dx,dy,a]=doorForRoom(room);
          x=dx+.27*Math.cos(a);y=dy+.27*Math.sin(a);yaw=a+Math.PI;reaching=stage==='securing';
        }
      }else if(p.role==='server'||p.role==='resident'){
        const phase=Math.sin(pace*.34);
        const offset=T.MathUtils.clamp(phase*1.5,-1,1);
        if(p.role==='server'){x+=offset*.63;yaw=phase===0?0:Math.cos(pace*.34)>0?0:Math.PI;}
        else{y+=offset*1.12;
          // Swing into the private suite as its resident approaches the threshold.
          suiteDoors[p.floor].rotation.y=-1.28*(1-T.MathUtils.smoothstep(y,8.03,8.70));yaw=Math.cos(pace*.34)>0?Math.PI/2:-Math.PI/2;}
        moving=Math.abs(phase)<.66;
      }
      if(p.role==='linen'){
        x+=.22*Math.sin(pace*.49);yaw+=.18*Math.sin(pace*.61);
      }
      if(p.role==='visitor'&&!moving)yaw+=.088*Math.sin(pace*.77);
      const sit=p.role==='seated',skin=['#bc8666','#80583f','#d3a182'][Math.floor(p.seed)%3];
      const work=p.role==='desk'||p.role==='linen'||(p.role==='chef'&&(!liveView||fresh&&live?.kitchen))||reaching;
      frame.position.set(x,Math.max(0,p.floor)*pitch+(moving?.018*Math.abs(beat):0),-y);
      frame.rotation.y=yaw-Math.PI/2;frame.updateMatrix();
      const hips=sit?.55:.88,breath=.009*Math.sin(pace*2);
      shape(round,0,hips+.24+breath,0,.194,.32,.137,p.swatch);
      shape(round,0,hips+.66+breath,-.016,.113,.145,.105,skin);
      shape(round,0,hips+.75+breath,.004,.117,.076,.106,p.role==='chef'?'#fff9eb':'#39302c');
      for(const side of [-1,1]){
        const swing=moving?side*.36*beat:0;
        shape(round,side*.091,hips-.19,sit?-.145:swing*.16,.083,.225,.082,'#393e42',sit?1.12:swing);
        shape(round,side*.09,sit?.23:.24,sit?-.27:swing*.57,.068,.209,.070,'#393e42',swing*.5);
        shape(round,side*.09,.072,sit?-.30:swing*.65-.034,.076,.054,.124,'#382f2c');
        const gesture=work?.46+.2*Math.sin(pace*2.8+side):moving?-swing:.10+.13*Math.sin(pace+side);
        shape(round,side*.208,hips+.25,gesture*.12,.062,.157,.065,p.swatch,gesture);
        shape(round,side*.211,hips+.03,-gesture*.24,.049,.128,.048,skin,gesture+.2);
      }
      if(p.job && (p.role==='loader'||stage==='securing')){
        const reach=reaching?Math.max(0,Math.min(1,live!.robot!.lid/1.25)):0;
        shape(square,0,1.08-.065*reach,-.24-.29*reach,.15,.018,.11,'#c7a769');
        shape(round,0,1.12-.065*reach,-.24-.29*reach,.095,.04,.07,'#f4e4c5');
      }
      if(p.role==='linen'||p.role==='server'){
        shape(square,0,hips+.05,-.23,.20,.021,.134,p.role==='linen'?'#fff1dd':'#ae915c');
        shape(round,0,hips+.10,-.23,.13,.044,.09,p.role==='linen'?'#cfc7af':'#eee9d8');
      }
      if(p.role==='porter'){
        shape(square,0,.22,-.41,.187,.045,.24,'#bca477');
        shape(square,0,.45,-.41,.174,.19,.203,floor===0?'#8f654e':'#e5dcca');
        if(floor>0)shape(square,0,.67,-.41,.17,.03,.19,'#aac0b5');
        for(const side of [-1,1])shape(round,side*.15,.11,-.43,.047,.081,.079,'#3c403c');
      }
    };
    for(const p of cast)if(p.floor===floor || (floor<0&&p.floor===0))drawPerson(p);
    if(fresh&&floor>=0)for(const [name,x,y,yaw,walking] of live?.people??[]){
      const cart=name==='service_cart';
      drawPerson({role:cart?'porter':'visitor',x:x-(cart?.20*Math.cos(yaw):0),y:y-(cart?.20*Math.sin(yaw):0),yaw,floor,
        seed:cart?3:7,swatch:cart?'#335747':'#aa7059'},!!walking);
    }
    for(const mesh of [round,square]){mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;}
  }
  return {update,render};
}
