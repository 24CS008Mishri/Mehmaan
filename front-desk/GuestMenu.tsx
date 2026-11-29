'use client';

import { useState } from 'react';
import { currentStay, formatINR, type BillLine } from '../lib/billing';
import { inventoryFor, lineTotal, orderLines, sameLines, type InventoryItem } from '../lib/inventory';
import { useStore, type Order } from '../lib/store';
import { rooms, type Room } from '../workflows/guest-data/property-guide';

export function OrderReview({ draft, onCancel, onConfirm }: {
  draft: Order; onCancel: () => void; onConfirm: (order: Order, lines: BillLine[]) => void;
}) {
  const { state } = useStore();
  const lines = orderLines(inventoryFor(state), draft.items);
  const changed = lines && draft.lines && !sameLines(lines, draft.lines);
  const stay = currentStay(state.billing, draft.room);
  const closed = stay.checkedOutAt || stay.id !== draft.stayId;
  return <section className="folio folio-card folio-flow guest-review" aria-label="Review order">
    <h2>Review order</h2>
    <span>Room {draft.room}</span>
    {changed && <p role="status">
      Menu details changed. Review the current total of {formatINR(lineTotal(lines))} before confirming.
    </p>}
    {lines ? <div className="folio-order-summary">
      {lines.map((line) => <div className="folio-line" key={line.itemId}>
        <span>{line.quantity} × {line.name}</span><strong>{formatINR(line.quantity * line.unitPaise)}</strong>
      </div>)}
      <div className="folio-line"><strong>Total</strong><strong>{lineTotal(lines) ? formatINR(lineTotal(lines)) : 'Complimentary'}</strong></div>
    </div> : <p role="status">One or more items are no longer available in the requested quantity.</p>}
    {closed && <p role="status">This order review belongs to a stay that has checked out.</p>}
    <div className="folio-choices">
      <button type="button" className="btn folio-primary" disabled={!lines || Boolean(closed)}
        onClick={() => { if (lines) onConfirm(draft, lines); }}>Confirm order</button>
      <button type="button" className="btn folio-secondary" onClick={onCancel}>Cancel order review</button>
    </div>
  </section>;
}

function MenuItem({ item, room, onReview }: { item: InventoryItem; room: string; onReview: (units: string[]) => void }) {
  const [quantity, setQuantity] = useState('1');
  const count = Number(quantity);
  return <article className="folio-card guest-menu-card" aria-label={item.englishName}>
    <small>{item.category}</small>
    <h2>{item.englishName}</h2>
    <strong>{item.pricePaise ? formatINR(item.pricePaise) : 'Complimentary'} <small>per {item.unit}</small></strong>
    {item.quantity ? <div className="folio-choices">
      <label className="field">Quantity<input className="input" type="number" min="1" max={Math.min(99, item.quantity)} step="1"
        value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
      <button type="button" className="btn folio-primary folio-gradient" disabled={!room || !Number.isSafeInteger(count) || count < 1 || count > Math.min(99, item.quantity)}
        onClick={() => onReview(Array.from({ length: count }, () => item.id))}>Review order</button>
    </div> : <span className="folio-status folio-status-choice">Sold out</span>}
  </article>;
}

export default function GuestMenu({ room, onRoom, onReview }: {
  room: string; onRoom: (room: Room | '') => void; onReview: (units: string[]) => void;
}) {
  const { state } = useStore();
  const items = Object.values(inventoryFor(state).items).filter(({ availability }) => availability === 'active');
  return <div className="folio folio-flow">
    <label className="field folio-room-select">Your room<select className="input" value={room} onChange={(event) => onRoom(event.target.value as Room | '')}>
      <option value="">Choose your room</option>{rooms.map((number) => <option key={number}>{number}</option>)}
    </select></label>
    <div className="guest-menu-grid">
      {items.map((item) => <MenuItem key={item.id} item={item} room={room} onReview={onReview} />)}
    </div>
    {!items.length && <p>No items are available to order.</p>}
  </div>;
}
