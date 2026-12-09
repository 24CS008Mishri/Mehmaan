import { mountHotel } from '../phase4a/viewer';
import type { CameraMode, Role, Snapshot } from '../phase3/types';
import { floorView, hasDeliveryRoute, type RobotId } from './routes';

export function createViewer(host: HTMLElement, role: Role) {
  const scene = mountHotel(host);
  let robot: RobotId = 'robot_1';
  scene.select(floorView[robot]);
  const home = role === 'staff' ? 'overview' : 'door';
  let mode: CameraMode = home, destination: string | undefined;
  let sequence: number | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function cameraMode(next: CameraMode) {
    mode = next;
    if(next==='onboard')scene.firstPerson();
    else if (next === 'follow') scene.followRobot(true);
    else if (next === 'door' && hasDeliveryRoute(destination)) scene.focusDoor(destination);
    else scene.select(floorView[robot]);
  }
  function hide() {
    scene.endReplay();
    sequence = undefined;
  }
  function update(data: Snapshot) {
    scene.activity(data);
    const nextRobot = data.floorRobot ?? 'robot_1';
    if (nextRobot !== robot) {
      hide();
      robot = nextRobot;
      mode = home;
      scene.select(floorView[robot]);
      destination = undefined;
    }
    const next = data.destination;
    if (next !== destination) {
      destination = next;
      scene.highlight(next);
      if (mode === 'door') cameraMode(mode);
    }
    clearTimeout(expiry);
    const sample = data.robot;
    if (!sample || data.link !== 'ready' || sample.ageMs >= 3500) { hide(); return; }
    expiry = setTimeout(hide, 3500 - sample.ageMs);
    if (sequence === sample.sequence) return;
    const reacquired = sequence === undefined;
    sequence = sample.sequence;
    const station=data.fleet?.find(row=>row.id===nextRobot);
    scene.showSample({...sample,stage:station?.active?.stage ?? (data.standalone==='docked'?'docked':data.order?.stage),
      destination:data.standalone==='docked'?undefined:data.destination,battery:station?.battery,
      encounter:Boolean(data.corridorWait || data.lidar?.behavior==='Slowing near an obstacle')});
    if (reacquired && (mode === 'follow' || mode === 'onboard')) cameraMode(mode);
    const canvas = host.querySelector('canvas');
    if (canvas) canvas.dataset.sequence = String(sequence);
  }
  return { update, cameraMode, dispose() { clearTimeout(expiry); scene.dispose(); } };
}
