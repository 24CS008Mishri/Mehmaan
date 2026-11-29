'use client';

import { useState } from 'react';
import { acceptsGuestFrame, deliveryScope, guestOrders, guestOrderStatus } from '../lib/guest-tracking';
import { displayOrderItems } from '../lib/order-details';
import { useStore } from '../lib/store';
import { rooms } from '../workflows/guest-data/property-guide';
import LiveRobotViewport from './LiveRobotViewport';
import { simulationHeight } from './SimulationPlaceholder';
import type { useFleet } from './useFleet';

export default function GuestDeliveryTracker({ fleet, room, orderId, onRoomChange, onOrderChange }: {
  fleet: ReturnType<typeof useFleet>;
  room: string;
  orderId: string | null;
  onRoomChange: (room: string) => void;
  onOrderChange: (orderId: string) => void;
}) {
  const { state, hydrated, getState } = useStore();
  const [editingRoom, setEditingRoom] = useState(false);
  const orders = guestOrders(state.orders, room, state.billing);
  const order = orders.find(({ id }) => id === orderId) ?? orders[0];
  const scope = order && deliveryScope(order, order.room);
  const source = scope && fleet.robots[scope.robotId]?.handle;

  return <section className="ops-panel ops-robot" aria-label="Delivery tracker">
    <div className="ops-stats">
      <div className="field">
        {!room || editingRoom ? <>
          <label htmlFor="tracking-room">Your room</label>
          <select className="input" id="tracking-room" value={room} onChange={(event) => {
            onRoomChange(event.target.value);
            setEditingRoom(false);
          }}>
            <option value="">Choose your room</option>
            {rooms.map((value) => <option key={value}>{value}</option>)}
          </select>
        </> : <div className="ops-delivery-actions">
          <span>Your room {room}</span>
          <button className="btn btn-secondary" type="button" onClick={() => setEditingRoom(true)}>Change room</button>
        </div>}
      </div>
      {hydrated && orders.length > 1 && <div className="field">
        <label htmlFor="tracking-order">Order to track</label>
        <select className="input" id="tracking-order" value={order.id} onChange={(event) => onOrderChange(event.target.value)}>
          {orders.map((entry) => <option key={entry.id} value={entry.id}>{displayOrderItems(entry)} · {entry.id}</option>)}
        </select>
      </div>}
    </div>
    {!hydrated ? <p role="status">Loading your orders…</p> : order ? <>
      <strong>{displayOrderItems(order)}</strong>
      <small className="ops-order-id text-muted">Order {order.id}</small>
      <p role="status">{guestOrderStatus(order, state.billing)}</p>
    </> : <p role="status">{room ? 'There are no orders for this room yet.' : 'Choose your room to find your orders.'}</p>}
    {hydrated && order && scope && source && <>
      <h2 className="card-title">Your delivery robot</h2>
      {order.phase === 'RETURNING' && <p>Returning to the desk</p>}
      {order.phase === 'PARKING' && <p>Parking at the desk</p>}
      <LiveRobotViewport key={`${scope.room}:${scope.taskId}`} source={source}
        acceptsFrame={(frame) => {
          const latest = getState();
          return acceptsGuestFrame(guestOrders(latest.orders, room, latest.billing), scope, frame);
        }}
        style={{ height: simulationHeight }} />
    </>}
    {hydrated && scope && order?.phase === 'ARRIVED' && !order.collected && <button type="button" className="btn btn-secondary"
      onClick={() => fleet.confirm(scope.orderId, scope.robotId, scope.taskId, 'ARRIVED')}>Confirm items collected</button>}
  </section>;
}
