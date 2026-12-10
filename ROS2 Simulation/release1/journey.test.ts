import {test,expect,vi} from 'vitest';
import * as T from 'three';
import {journeyScene} from './journey';
import {doorForRoom,hasDeliveryRoute} from '../phase4b/routes';

test('each floor instantiates eight doorway cues at the routed room anchors',()=>{
  const levels=[new T.Group(),new T.Group(),new T.Group()];
  const scene=journeyScene({} as HTMLElement,levels,3);
  scene.update([]);
  levels.forEach((level,f)=>{
    const rings=level.children.filter(o=>o instanceof T.Mesh && o.geometry instanceof T.RingGeometry);
    expect(rings).toHaveLength(8);
    rings.forEach((ring,i)=>{
      const id=String((f+1)*100+i+1);
      if(!hasDeliveryRoute(id))throw Error(id);
      expect([ring.position.x,-ring.position.z]).toEqual(doorForRoom(id).slice(0,2));
    });
  });
});

test('room and dispatch popups expire independently and only a new status revives them',()=>{
  vi.useFakeTimers();
  const shown=new Set<string>();
  vi.stubGlobal('document',{createElement:()=>({dataset:{},style:{},remove(){shown.delete(this.dataset.journey);}} as {dataset:{journey:string};style:object;remove():void})});
  const host={append:(el:HTMLElement)=>shown.add(el.dataset.journey!)};
  const scene=journeyScene(host as unknown as HTMLElement,[new T.Group(),new T.Group(),new T.Group()],3);
  const row={id:'first',created:Date.now(),room:'108',items:'Water',status:'Queued'};
  const draw=()=>{scene.update([row]);scene.draw(0,new T.OrthographicCamera(),true);};
  try{
    draw();expect([...shown]).toEqual(['108']);
    vi.advanceTimersByTime(1000);draw();expect(shown.has('dispatch')).toBe(true);
    vi.advanceTimersByTime(9000);draw();expect([...shown]).toEqual(['dispatch']);
    vi.advanceTimersByTime(1000);draw();expect(shown.size).toBe(0);
    row.status='Preparing';draw();expect(shown.size).toBe(2);
  }finally{scene.dispose();vi.unstubAllGlobals();vi.useRealTimers();}
});

test('offscreen cards clamp cleanly and multiple orders on one room de-overlap with dispatch',()=>{
  const created=new Map<string,{dataset:{journey?:string;offscreen?:string};style:{left?:string;top?:string};textContent?:string;hidden?:boolean;remove():void}>();
  vi.stubGlobal('document',{createElement:()=>{
    const el={dataset:{},style:{},remove(){if(el.dataset.journey)created.delete(el.dataset.journey);}} as {dataset:{journey?:string;offscreen?:string};style:{left?:string;top?:string};textContent?:string;hidden?:boolean;remove():void};
    return el;
  }});
  const host={append:(el:{dataset:{journey?:string}})=>{if(el.dataset.journey)created.set(el.dataset.journey,el as never);}};
  const scene=journeyScene(host as unknown as HTMLElement,[new T.Group(),new T.Group(),new T.Group()],3);
  const cam=new T.OrthographicCamera(-1,1,1,-1,.1,100);
  cam.position.set(14,10,-7);cam.lookAt(14,0,-7);cam.updateMatrixWorld();
  const t=Date.now()-2000;
  try{
    scene.update([
      {id:'a',created:t,room:'108',items:'Water',status:'Preparing'},
      {id:'b',created:t,room:'108',items:'Sandwich',status:'Preparing'},
    ]);
    scene.draw(0,cam,true);
    const r=created.get('108')!, d=created.get('dispatch')!;
    expect(r.hidden).toBe(false);
    expect(r.textContent).toContain('Room 108 · 2 orders');
    expect(d.hidden).toBe(false);
    expect(d.dataset.offscreen).toBe('1');
    expect(parseFloat(d.style.left!)).toBeGreaterThanOrEqual(9);
  }finally{scene.dispose();vi.unstubAllGlobals();}
});
