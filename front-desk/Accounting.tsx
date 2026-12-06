'use client';

import { useState } from 'react';
import { accountingStatus, accountingStays, paymentTotal, remainingAfterCash, type AccountingStay } from '../lib/accounting';
import { currentStay, formatINR, type Charge } from '../lib/billing';
import { displayOrderItems } from '../lib/order-details';
import { orderStatus, useStore } from '../lib/store';
import { ChargeStatus, ConfirmCashButton, orderRef, paymentLabel, timestamp } from './RoomBilling';

const money = formatINR;
const filters = ['All statuses', 'Outstanding', 'Awaiting cash confirmation', 'Settled'] as const;
type Filter = (typeof filters)[number];

function showTime(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? `${timestamp(value)} IST` : 'Date unavailable';
}

function stayDescription({ stay, current, orders }: AccountingStay) {
  if (stay.openedAt) return `Opened ${showTime(stay.openedAt)}`;
  if (stay.checkedOutAt) return `Checked out ${showTime(stay.checkedOutAt)}`;
  const first = orders.at(-1)?.createdAt;
  return first && Number.isFinite(Date.parse(first)) ? `First order ${showTime(first)}` : current ? 'Current stay' : 'Past stay';
}

function chargeItems(charge: Charge) {
  return charge.lines.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ');
}

function StayStatus({ row }: { row: AccountingStay }) {
  const status = accountingStatus(row);
  const tone = status === 'Settled' ? 'paid' : status === 'Payment status unknown' ? 'void' : 'choice';
  return <span className={`folio-status folio-status-${tone}`}>{status}</span>;
}

function StayDetail({ row, onClose }: { row: AccountingStay; onClose: () => void }) {
  const { state, request, localDemo } = useStore();
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState(false);
  const chargesByOrder = new Map(row.charges.map((charge) => [charge.orderId, charge]));
  const chargesById = new Map(row.charges.map((charge) => [charge.id, charge]));
  return <section className="folio-card accounting-detail" aria-label={`Accounting detail for room ${row.stay.room}`}>
    <header className="accounting-detail-head">
      <div>
        <h2>Room {row.stay.room}</h2>
        <small>{stayDescription(row)}</small>
        {row.stay.openedAt && row.stay.checkedOutAt && <small>Checked out {showTime(row.stay.checkedOutAt)}</small>}
        {!row.current && !row.stay.checkedOutAt && <small>Previous stay · checkout date unavailable</small>}
      </div>
      <button type="button" className="folio-link" onClick={onClose}>Back to stays</button>
    </header>
    <div className="accounting-due">
      <span>Remaining due</span>
      <strong aria-live="polite">{money(row.due)}</strong>
      <StayStatus row={row} />
    </div>
    {localDemo && row.stay.checkedOutAt && currentStay(state.billing, row.stay.room).id === row.stay.id &&
      <form className="folio-flow" onSubmit={async (event) => {
        event.preventDefault();
        if (opening) return;
        setOpening(true);
        const outcome = await request({ op: 'manual', requestId: crypto.randomUUID(), action: {
          type: 'BILLING', action: { kind: 'new-stay', room: row.stay.room, stayId: row.stay.id,
            id: crypto.randomUUID(), now: new Date().toISOString() },
        } });
        setNotice(outcome.applied ? 'New demo stay opened.' : 'The new stay could not be opened.');
        setOpening(false);
      }}>
        <button type="submit" className="btn folio-primary" disabled={opening}>Open next stay</button>
      </form>}

    {row.pendingCash.length > 0 && <section className="accounting-block" aria-label="Pending cash">
      <h3>Pending cash</h3>
      {row.pendingCash.map((request) => <div className="accounting-cash" key={request.id}>
        <strong>{money(request.amountPaise)} requested</strong>
        <small>{showTime(request.createdAt)}</small>
        <span>{money(remainingAfterCash(row, request))} will remain due after confirmation.</span>
        <ConfirmCashButton attempt={request} onConfirmed={() => setNotice(`Confirmed ${money(request.amountPaise)} cash.`)} />
      </div>)}
    </section>}
    {notice && <p role="status">{notice}</p>}

    {row.choices.length > 0 && <section className="accounting-block">
      <h3>Awaiting a payment choice</h3>
      <p>These orders block checkout until the guest chooses how to pay.</p>
      <ul className="folio-ledger">{row.choices.map((charge) => <li className="folio-line" key={charge.id}>
        <span><small title={charge.orderId}>Order {orderRef(charge.orderId)}</small><br />{chargeItems(charge)}</span>
        <strong>{money(charge.amountPaise)}</strong>
      </li>)}</ul>
    </section>}

    <section className="accounting-block">
      <h3>Order history</h3>
      {row.orders.length ? <ul className="folio-ledger">{row.orders.map((order) => {
        const charge = chargesByOrder.get(order.id);
        const paid = charge?.paymentId ? state.billing?.attempts[charge.paymentId] : undefined;
        return <li className="folio-line" key={order.id}>
          <div>
            <strong>{charge ? chargeItems(charge) : displayOrderItems(order)}</strong>
            <small title={order.id}>Order {orderRef(order.id)} · {showTime(order.createdAt)}</small>
            <div className="accounting-labels">
              {charge ? <ChargeStatus charge={charge} billing={state.billing} /> :
                <span className="folio-status">{order.stayId && order.total === 0 ? 'Complimentary' : 'Payment status unknown'}</span>}
              {paid && <small>{paid.purpose === 'order' ? 'Paid at order' : 'Room bill settlement'}</small>}
            </div>
            <small>Delivery · {orderStatus(order)}</small>
          </div>
          <strong>{money(charge?.amountPaise ?? Math.round(order.total * 100))}</strong>
        </li>;
      })}</ul> : <p>No orders for this stay.</p>}
    </section>

    <section className="accounting-block">
      <h3>Payment history</h3>
      {row.payments.length ? <ul className="folio-ledger">{row.payments.map((payment) => <li className="folio-line" key={payment.id}>
        <div>
          <strong>{paymentLabel(payment.method)}</strong>
          <small>{showTime(payment.paidAt ?? payment.createdAt)}</small>
          <small className="folio-reference">Receipt {payment.receipt ?? 'unavailable'}</small>
          <div className="accounting-coverage">
            {payment.chargeIds.map((id) => {
              const charge = chargesById.get(id);
              return charge && <small key={id} title={charge.orderId}>
                Order {orderRef(charge.orderId)} · {chargeItems(charge)} · {money(charge.amountPaise)}
              </small>;
            })}
          </div>
          {payment.confirmedBy && <small>Confirmed by staff session {payment.confirmedBy.slice(0, 8)}</small>}
        </div>
        <strong>{money(payment.amountPaise)}</strong>
      </li>)}</ul> : <p>No payments recorded for this stay.</p>}
    </section>
  </section>;
}

export default function Accounting({ initialRoom = '' }: { initialRoom?: string }) {
  const { state, localDemo } = useStore();
  const [scope, setScope] = useState<'current' | 'past'>('current');
  const [query, setQuery] = useState(initialRoom);
  const [filter, setFilter] = useState<Filter>('All statuses');
  const [selectedId, setSelectedId] = useState('');
  const scoped = accountingStays(state).filter(({ current, stay }) =>
    current === (scope === 'current') && (localDemo || stay.openedAt));
  const rows = scoped.filter((row) => row.stay.room.includes(query.trim()) && (
    filter === 'All statuses' ||
    (filter === 'Outstanding' ? row.due > 0 : accountingStatus(row) === filter)
  ));
  const selected = scoped.find(({ stay }) => stay.id === selectedId);
  const totals = [
    ['Total outstanding', rows.reduce((sum, row) => sum + row.due, 0)],
    ['Collected online', rows.reduce((sum, row) => sum + row.paidOnline, 0)],
    ['Confirmed cash', rows.reduce((sum, row) => sum + row.confirmedCash, 0)],
    ['Pending cash', rows.reduce((sum, row) => sum + paymentTotal(row.pendingCash), 0)],
  ] as const;
  const empty = filter === 'Outstanding' && !query.trim() && scope === 'current'
    ? 'All current stays are settled or have no posted balance.'
    : 'No stays match the selected filters.';

  return <div className="folio accounting">
    <dl className="accounting-totals" aria-label="Accounting totals">
      {totals.map(([label, amount]) => <div className="folio-card" key={label}>
        <dt>{label}</dt><dd>{money(amount)}</dd>
        {label === 'Pending cash' && <small>Already included in outstanding</small>}
      </div>)}
    </dl>
    <div className={`accounting-split${selected ? ' has-detail' : ''}`}>
      <section className="folio-card accounting-rooms" aria-label="Stay balances">
        <h2>Stay balances</h2>
        <div className="accounting-filters">
          <div className="field">
            <label htmlFor="accounting-room">Find a room</label>
            <input className="input" id="accounting-room" type="search" inputMode="numeric" value={query} onChange={(event) => {
              setQuery(event.target.value);
              setSelectedId('');
            }} />
          </div>
          <div className="field">
            <label htmlFor="accounting-scope">Stays</label>
            <select className="input" id="accounting-scope" value={scope} onChange={(event) => {
              setScope(event.target.value === 'past' ? 'past' : 'current');
              setSelectedId('');
            }}>
              <option value="current">Current stays</option>
              <option value="past">Checked-out stays</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="accounting-status">Payment status</label>
            <select className="input" id="accounting-status" value={filter} onChange={(event) => {
              const value = event.target.value;
              setFilter(filters.find((option) => option === value) ?? 'All statuses');
            }}>
              {filters.map((option) => <option key={option}>{option}</option>)}
            </select>
          </div>
        </div>
        {rows.length ? <>
          <div className="ops-table accounting-table">
            <table className="table">
              <thead><tr><th>Room / stay</th><th>Total charges</th><th>Paid online</th><th>Confirmed cash</th><th>Remaining due</th><th>Status</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.stay.id} data-current={row.stay.id === selectedId}>
                <td>
                  <button type="button" className="folio-link" aria-pressed={row.stay.id === selectedId}
                    onClick={() => setSelectedId(row.stay.id)}>Room {row.stay.room}</button>
                  <small>{stayDescription(row)}</small>
                  <small title={row.stay.id}>Stay {orderRef(row.stay.id)}</small>
                </td>
                <td>{money(row.totalCharges)}</td><td>{money(row.paidOnline)}</td><td>{money(row.confirmedCash)}</td>
                <td><strong>{money(row.due)}</strong></td><td><StayStatus row={row} /></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="accounting-cards">
            {rows.map((row) => <button className="accounting-room-card" type="button" key={row.stay.id}
              onClick={() => setSelectedId(row.stay.id)}>
              <span><strong>Room {row.stay.room}</strong><small>{stayDescription(row)}</small><StayStatus row={row} /></span>
              <span><small>Remaining due</small><strong>{money(row.due)}</strong></span>
              <span className="accounting-card-figures">
                <small>Charges <b>{money(row.totalCharges)}</b></small>
                <small>Online <b>{money(row.paidOnline)}</b></small>
                <small>Cash <b>{money(row.confirmedCash)}</b></small>
              </span>
            </button>)}
          </div>
        </> : <p className="accounting-empty">{empty}</p>}
      </section>
      {selected ? <StayDetail key={selected.stay.id} row={selected} onClose={() => setSelectedId('')} /> :
        <aside className="folio-card accounting-intro"><p>Select a stay to open its ledger.</p></aside>}
    </div>
  </div>;
}
