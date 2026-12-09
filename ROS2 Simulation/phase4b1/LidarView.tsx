import type { Snapshot } from '../phase3/types';

export default function LidarView({lidar,recovery}: Pick<Snapshot,'lidar'> & {recovery?:string}) {
  const pose = lidar?.pose;
  const path = pose && lidar?.path.map(([x,y]) => {
    const dx=x-pose[0], dy=y-pose[1], c=Math.cos(pose[2]), s=Math.sin(pose[2]);
    return [dx*s-dy*c, -dx*c-dy*s].join(',');
  }).join(' ');
  const behavior=lidar?.behavior;
  const state=behavior==='Waiting for the corridor to clear'?'Obstacle detected · Stopped':
    behavior==='Slowing near an obstacle'?'Obstacle detected · Slowing':
    behavior==='Scan stale · stopped'?'Scan stale · Stopped':
    behavior==='Following the Nav2 path'?(lidar?.recent?'Path clear · Resuming':'Path clear'):behavior;
  const detail=behavior==='Waiting for the corridor to clear'?'Corridor obstacle inside 0.42 m stop zone':
    behavior==='Slowing near an obstacle'?'Object within 0.72 m caution band':
    behavior==='Following the Nav2 path'&&lidar?.recent?`Last encounter · ${lidar.recent} (cleared)`:
    lidar?.recent?`Last encounter · ${lidar.recent}`:undefined;
  return <aside style={{position:'absolute',right:8,bottom:8,width:'min(38%,216px)',background:'#102624f5',color:'#fff4da',borderRadius:12,padding:10,border:'1px solid #fff4da1f'}}>
    <strong>LiDAR · robot forward ↑</strong>
    <svg viewBox="-2 -2 4 4" style={{display:'block',width:'100%'}} aria-label="Measured scan and Nav2 plan">
      {[.5,1,1.5,2].map(r=><circle key={r} r={r} fill="none" stroke="#546f69" strokeWidth=".008"/>)}
      <rect x="-.72" y="-1.65" width="1.44" height="1.45" fill="none" stroke="#a3c8bf" strokeWidth=".014" strokeDasharray=".05 .04"/>
      <rect x="-.205" y="-.72" width=".41" height="1.44" fill="#ddad4b" opacity=".42"/>
      <rect x="-.205" y="-.42" width=".41" height=".84" fill="#e36b50" opacity=".7"/>
      {path && <polyline points={path} fill="none" stroke="#ffda75" strokeWidth=".035"/>}
      {lidar?.hits.map(([x,y],i)=><circle key={i} cx={-y} cy={-x} r=".027" fill={Math.abs(y)<.205 && Math.abs(x)<.72 ? "#ffbd79":"#8cfff0"}/>)}
      <rect x="-.158" y="-.18" width=".316" height=".36" rx=".05" fill="#eee6cb"/>
    </svg>
    <small>{state ?? 'Scan stale or unavailable'}{lidar?.replanned && ' · Rerouting'}{detail && <><br/>{detail}</>}{recovery && <><br/>Recovery · {recovery}</>}<br/>0.5 m rings · Amber slows · Red stops<br/>Dashed area monitors crossing motion</small>
  </aside>;
}
