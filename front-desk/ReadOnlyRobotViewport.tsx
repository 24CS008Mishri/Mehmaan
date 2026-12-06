'use client';

import { useEffect, useState } from 'react';
import type { SimulatorPose } from '../workflows/robotics/simulation-protocol';
import LiveRobotViewport from './LiveRobotViewport';
import RobotSimulation, { type SimHandle } from './RobotSimulation';
import SimulationPlaceholder, { simulationHeight } from './SimulationPlaceholder';

export default function ReadOnlyRobotViewport({ robotId, scene }: { robotId: string; scene?: SimulatorPose }) {
  const [handle, setHandle] = useState<SimHandle>();
  const [error, setError] = useState('');

  useEffect(() => { handle?.viewPose(scene); }, [handle, scene]);

  return <>
    {!error && <RobotSimulation robotId={robotId} readOnly onReady={setHandle} onError={(message) => {
      setHandle(undefined);
      setError(message);
    }} />}
    {handle ? <LiveRobotViewport source={handle} style={{ height: simulationHeight }} /> :
      <SimulationPlaceholder message={error || 'Starting simulator…'} />}
    {error && <button type="button" className="btn btn-secondary" onClick={() => setError('')}>Retry simulator</button>}
  </>;
}
