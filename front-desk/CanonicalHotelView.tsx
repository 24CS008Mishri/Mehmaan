'use client';

import { useState } from 'react';
import ArchitecturalView from '../ROS2 Simulation/phase4a/ArchitecturalView';
import { floors, roomFloor, type FloorId, type Room } from '../lib/hotel/layout';

export default function CanonicalHotelView({ status, onManage, details }: {
  status?: Readonly<Partial<Record<Room, string>>>;
  onManage?: (room: Room) => void;
  details?: Readonly<Partial<Record<Room, string[]>>>;
}) {
  const [view, setView] = useState<FloorId | 'exterior'>('exterior');
  const [room, select] = useState<Room>();
  const floor = floors.find(floor => floor.id === view);
  const label = (id: Room) => status?.[id] ? status[id][0].toUpperCase() + status[id].slice(1) : undefined;
  return <section aria-label="Canonical hotel architecture">
    <div className="stay-actions">
      <label>Hotel view <select className="input" value={view} onChange={event => {
        setView(event.target.value as typeof view);
        select(undefined);
      }}>
        <option value="exterior">Exterior</option>
        {floors.map(floor => <option key={floor.id} value={floor.id}>{floor.name}</option>)}
      </select></label>
      <label>Inspect room <select className="input" value={room ?? ''} onChange={event => {
        const value = event.target.value as Room;
        select(value || undefined);
        const destination = roomFloor(value);
        if (destination) setView(destination.id);
      }}>
        <option value="">Choose a room</option>
        {(floor ? [floor] : floors).map(group => <optgroup key={group.id} label={group.name}>
          {group.rooms.map(id => <option key={id} value={id}>Room {id}{label(id) ? ' · ' + label(id) : ''}</option>)}
        </optgroup>)}
      </select></label>
      {room && <output>Room {room} · {roomFloor(room)?.name}{label(room) && ' · ' + label(room)}</output>}
      {room && onManage && <button type="button" className="btn btn-secondary" onClick={() => onManage(room)}>Manage room {room}</button>}
    </div>
    <ArchitecturalView view={view} room={room} onRoom={select} status={status} />
    {details && <div className="stay-actions" aria-label="Room status list">
      {(floor ? floor.rooms : floors.flatMap(group => group.rooms)).map(id => <button key={id} type="button"
        aria-pressed={id === room} data-room-status={status?.[id]} onClick={() => { select(id); setView(roomFloor(id)!.id); }}>
        {id} · {status?.[id]}
      </button>)}
    </div>}
    {room && details?.[room]?.map(task => <p key={task}>{task}</p>)}
  </section>;
}
