'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  currentStay, formatINR, outstanding, stayCharges,
  type Billing, type Charge, type PaymentAttempt, type PaymentMethod,
} from '../lib/billing';
import { demoPaymentProvider } from '../lib/payment-provider';
import { useStore } from '../lib/store';

const now = () => new Date().toISOString();
const money = formatINR;
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
export const timestamp = (value: string) => date.format(new Date(value));
export const paymentLabel = (method: PaymentMethod) => method === 'cash' ? 'Cash at reception' : 'Demo online payment';
export const orderRef = (id: string) => `#${id.slice(-8).toUpperCase()}`;
const describe = (charge: Charge) => charge.lines.map(({ quantity, name }) => `${quantity} × ${name}`).join(', ');

export function ChargeStatus({ charge, billing }: { charge: Charge; billing?: Billing }) {
  const payment = charge.paymentId && billing?.attempts[charge.paymentId];
  const [icon, text] = {
    choice: ['◷', 'Payment choice needed'],
    room: ['＋', 'Added to room bill'],
    paid: ['✓', payment && payment.method === 'cash' ? 'Paid at reception' : 'Paid online'],
    void: ['×', 'Cancelled · no charge'],
  }[charge.status];
  return <span className={`folio-status folio-status-${charge.status}`}><span aria-hidden="true">{icon}</span><span>{text}</span></span>;
}

export function FolioDialog({ onClose, children, label, className = '', closeLabel = 'Close payment', ignoreRepeatedClicks = false }: {
  onClose: () => void; children: ReactNode; label: string; className?: string; closeLabel?: string; ignoreRepeatedClicks?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className={`folio-dialog folio ${className}`} aria-label={label}
    onClickCapture={ignoreRepeatedClicks ? (event) => {
      if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); }
    } : undefined}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <button type="button" className="folio-close" aria-label={closeLabel} onClick={onClose}>×</button>
    {children}
  </dialog>;
}

function DemoCode() {
  return <div className="folio-qr" aria-hidden="true">
    {Array.from({ length: 441 }, (_, i) => {
      const x = i % 21, y = Math.floor(i / 21);
      const corner = [[0, 0], [14, 0], [0, 14]].find(([left, top]) => x >= left && x < left + 7 && y >= top && y < top + 7);
      const edge = corner ? Math.max(Math.abs(x - corner[0] - 3), Math.abs(y - corner[1] - 3)) : undefined;
      const filled = edge === undefined ? ((x * 17 + y * 11 + (x * y) % 13) % 7) < 3 : edge === 3 || edge <= 1;
      return <span key={i} className={filled ? 'folio-qr-dark' : ''} />;
    })}
    <b>M</b>
  </div>;
}

function Receipt({ attempt }: { attempt: PaymentAttempt }) {
  return <div className="folio-receipt">
    <span className="folio-status folio-status-paid"><span aria-hidden="true">✓</span>{paymentLabel(attempt.method)}</span>
    <strong>{money(attempt.amountPaise)}</strong>
    <small>Demo receipt <span className="folio-reference">{attempt.receipt}</span></small>
    {attempt.paidAt && <small>{timestamp(attempt.paidAt)} IST</small>}
  </div>;
}

function OnlinePayment({ attempt, onBack, onClose, onCheckout }: {
  attempt: PaymentAttempt; onBack: () => void; onClose: () => void; onCheckout?: () => void;
}) {
  const { state, dispatch } = useStore();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    try {
      const result = await demoPaymentProvider.confirm(attempt);
      if (!await dispatch({ type: 'BILLING', action: { kind: 'settle', id: result.attemptId, method: 'online', receipt: result.receipt, now: now() } })) {
        setError('This payment is no longer active. Return to your bill to review it.');
      }
    } catch {
      setError('The demo payment could not be recorded. Try again.');
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  }

  if (attempt.status === 'paid') {
    const charges = stayCharges(state.billing, attempt.stayId);
    const balance = outstanding(charges);
    const canCheckout = onCheckout && !balance && !charges.some(({ status }) => status === 'choice');
    return <div className="folio-flow">
      <h2>Payment recorded</h2><Receipt attempt={attempt} />
      <p role="status">{attempt.purpose === 'folio' ? `Outstanding balance ${money(balance)}` : 'Your order is ready for staff assignment.'}</p>
      <div className="folio-choices">
        {canCheckout && <button type="button" className="btn folio-primary" onClick={onCheckout}>Continue to checkout</button>}
        <button type="button" className={`btn ${canCheckout ? 'folio-secondary' : 'folio-primary'}`} onClick={onClose}>Done</button>
      </div>
    </div>;
  }
  if (attempt.status !== 'pending') return <div className="folio-flow">
    <h2>Payment closed</h2><p>Review your updated bill before starting another payment.</p>
    <button type="button" className="btn folio-secondary" onClick={onBack}>Go back</button>
  </div>;
  return <div className="folio-flow folio-online">
    <h2>Mehmaan online payment</h2>
    <span className="folio-money">{money(attempt.amountPaise)}</span>
    <DemoCode />
    <p>Demo payment · No money will be transferred.</p>
    <button type="button" className="btn folio-primary" disabled={working} onClick={() => void confirm()}>
      {working ? 'Recording payment…' : 'Simulate successful payment'}
    </button>
    <button type="button" className="btn folio-secondary" disabled={working} onClick={async () => {
      dispatch({ type: 'BILLING', action: { kind: 'cancel-attempt', id: attempt.id, method: 'online' } });
      onBack();
    }}>Cancel payment</button>
    {error && <p role="status">{error}</p>}
  </div>;
}

function usePaymentStart(room: string) {
  const { state, dispatch, getState } = useStore();
  const stay = currentStay(state.billing, room);
  async function start(method: PaymentMethod, orderId?: string) {
    const id = crypto.randomUUID();
    await dispatch({ type: 'BILLING', action: { kind: 'start-attempt', id, stayId: stay.id, room, method, orderId, now: now() } });
    const billing = getState().billing;
    return Object.values(billing?.attempts ?? {}).find((attempt) =>
      attempt.stayId === stay.id && attempt.method === method && attempt.status === 'pending' &&
      (orderId ? attempt.purpose === 'order' && attempt.chargeIds.includes(`charge-${orderId}`) : attempt.purpose === 'folio'));
  }
  return { stay, start };
}

export function OrderPayment({ charge, room, initialAttemptId, onClose, onBill, inline }: {
  charge: Charge; room: string; initialAttemptId?: string; onClose: () => void; onBill: () => void; inline?: boolean;
}) {
  const { state, dispatch } = useStore();
  const { stay, start } = usePaymentStart(room);
  const existing = Object.values(state.billing?.attempts ?? {}).find((payment) =>
    payment.stayId === stay?.id && payment.method === 'online' && payment.status === 'pending' &&
    payment.purpose === 'order' && payment.chargeIds.includes(charge.id));
  const [attemptId, setAttemptId] = useState(() => initialAttemptId ?? existing?.id ?? '');
  const selected = state.billing?.attempts[attemptId];
  const attempt = selected?.stayId === stay?.id && selected?.method === 'online' &&
    selected.purpose === 'order' && selected.chargeIds.includes(charge.id) ? selected : undefined;
  const amount = money(charge.amountPaise);
  const content = attempt ? <OnlinePayment attempt={attempt} onBack={() => setAttemptId('')} onClose={onClose} /> :
      charge.status === 'room' ? <div className="folio-flow">
        <h2>Added to room bill</h2>
        <div className="folio-receipt" role="status">
          <strong>{money(outstanding(stayCharges(state.billing, stay.id)))}</strong>
          <span>New outstanding balance</span>
        </div>
        <button type="button" className="btn folio-primary" onClick={onBill}>View room bill</button>
        <button type="button" className="btn folio-secondary" onClick={onClose}>Done</button>
      </div> : charge.status === 'choice' ? <div className="folio-flow">
        <h2>Choose how to pay</h2>
        <div className="folio-order-summary">
          <small>Order {orderRef(charge.orderId)}</small>
          {charge.lines.map((line) => <div className="folio-line" key={line.itemId}>
            <span>{line.quantity} × {line.name}</span><strong>{money(line.quantity * line.unitPaise)}</strong>
          </div>)}
          <div className="folio-line"><strong>Total</strong><strong>{amount}</strong></div>
        </div>
        <div className="folio-choices">
          <button type="button" className="btn folio-primary" onClick={async () => {
            const pending = await start('online', charge.orderId);
            if (pending) setAttemptId(pending.id);
          }}>Pay {amount} now</button>
          <button type="button" className="btn folio-secondary" onClick={() => dispatch({
            type: 'BILLING', action: { kind: 'room-charge', orderId: charge.orderId, stayId: stay.id },
          })}>Add {amount} to room bill</button>
        </div>
      </div> : <div className="folio-flow">
        <h2>{charge.status === 'paid' ? 'Order already paid' : 'Order cancelled'}</h2>
        <button type="button" className="btn folio-secondary" onClick={onClose}>Done</button>
      </div>;
  return inline ? <section className="live-order-payment" aria-label="Order payment">
    <button className="live-order-close" onClick={onClose} type="button" aria-label="Close payment">×</button>
    {content}
  </section> : <FolioDialog label="Order payment" onClose={onClose}>{content}</FolioDialog>;
}

export function RoomBill({ room, onChoice, onCheckout }: {
  room: string; onChoice: (id: string) => void; onCheckout: () => void;
}) {
  const { state } = useStore();
  const { stay, start } = usePaymentStart(room);
  const [attemptId, setAttemptId] = useState('');
  const charges = stayCharges(state.billing, stay.id).reverse();
  const balance = outstanding(charges);
  const payments = Object.values(state.billing?.attempts ?? {}).filter(({ stayId }) => stayId === stay.id);
  const cash = payments.find(({ method, status }) => method === 'cash' && status === 'pending');
  const online = payments.find(({ purpose, method, status }) => purpose === 'folio' && method === 'online' && status === 'pending');
  const active = payments.find(({ id }) => id === attemptId);
  return <div className="folio folio-layout">
    <section className="folio-card folio-balance">
      <span className="folio-room">Room {room}</span>
      <h2>Outstanding balance</h2>
      <div className="folio-money" aria-live="polite">{money(balance)}</div>
      {cash && <div className="folio-cash-note" role="status"><span aria-hidden="true">◷</span>
        <div><strong>Awaiting confirmation from reception</strong><br />{money(cash.amountPaise)} cash request</div></div>}
      {balance > 0 && <div className="folio-choices">
        <button type="button" className="btn folio-primary" onClick={async () => {
          const payment = await start('online');
          if (payment) setAttemptId(payment.id);
        }}>{online ? 'Continue online payment' : `Pay ${money(balance)} online`}</button>
        <button type="button" className="btn folio-secondary" disabled={Boolean(cash)} onClick={() => start('cash')}>Pay cash at reception</button>
      </div>}
      <button type="button" className="folio-link" onClick={onCheckout}>View checkout summary</button>
    </section>
    <section className="folio-card">
      <h2>Stay itemization</h2>
      {charges.length ? <ul className="folio-ledger">{charges.map((charge) => <li className="folio-line" key={charge.id}>
        <div><strong>{describe(charge)}</strong>
          <small title={charge.orderId}>Order {orderRef(charge.orderId)} · {timestamp(charge.createdAt)} IST</small>
          <ChargeStatus charge={charge} billing={state.billing} />
          {charge.status === 'choice' && <button type="button" className="folio-link" onClick={() => onChoice(charge.orderId)}>Finish payment choice</button>}
        </div><strong>{money(charge.amountPaise)}</strong>
      </li>)}</ul> : <p>There are no charges for this stay.</p>}
    </section>
    {payments.some(({ status }) => status === 'paid') && <section className="folio-card folio-flow">
      <h2>Payment receipts</h2>
      {payments.filter(({ status }) => status === 'paid').reverse().map((attempt) => <Receipt key={attempt.id} attempt={attempt} />)}
    </section>}
    {active && <FolioDialog label="Room bill online payment" onClose={() => setAttemptId('')}>
      <OnlinePayment attempt={active} onBack={() => setAttemptId('')} onClose={() => setAttemptId('')} onCheckout={onCheckout} />
    </FolioDialog>}
  </div>;
}

export function Checkout({ room, onChoice, onBill }: {
  room: string; onChoice: (id: string) => void; onBill: () => void;
}) {
  const { state, dispatch } = useStore();
  const stay = currentStay(state.billing, room);
  const charges = stayCharges(state.billing, stay.id);
  const choices = charges.filter(({ status }) => status === 'choice');
  const balance = outstanding(charges);
  return <section className="folio folio-card folio-flow">
    <span className="folio-room">Room {room}</span>
    <h2>{stay.checkedOutAt ? 'Checked out' : 'Checkout summary'}</h2>
    <div className="folio-line"><span>Outstanding room bill</span><strong>{money(balance)}</strong></div>
    {balance > 0 && <button className="folio-link" type="button" onClick={onBill}>Settle the outstanding room bill</button>}
    {choices.length > 0 && <ul className="folio-ledger">{choices.map((charge) => <li className="folio-line" key={charge.id}>
      <span>{describe(charge)} · {money(charge.amountPaise)}</span>
      <button className="folio-link" type="button" onClick={() => onChoice(charge.orderId)}>Finish payment choice</button>
    </li>)}</ul>}
    {stay.checkedOutAt ? <p>Reception can open your next stay.</p> : <button className="btn folio-primary folio-gradient" type="button"
      disabled={balance > 0 || choices.length > 0} onClick={() => dispatch({
        type: 'BILLING', action: { kind: 'checkout', room, stayId: stay.id, now: now() },
      })}>Complete checkout</button>}
  </section>;
}

export function ConfirmCashButton({ attempt, onConfirmed }: { attempt: PaymentAttempt; onConfirmed?: () => void }) {
  const { dispatch } = useStore();
  return <button type="button" className="btn folio-primary" onClick={async () => {
    if (await dispatch({ type: 'BILLING', action: { kind: 'settle', id: attempt.id, method: 'cash', now: now() } })) onConfirmed?.();
  }}>Confirm cash received</button>;
}

export function CashConfirmations() {
  const { state, dispatch } = useStore();
  const [notice, setNotice] = useState('');
  const requests = Object.values(state.billing?.attempts ?? {}).filter(({ status, method }) => status === 'pending' && method === 'cash');
  return <section className="folio folio-card folio-flow" aria-label="Reception cash requests">
    <h2>Cash at reception</h2>
    {requests.length ? <ul className="folio-ledger">
      {requests.map((attempt) => <li className="folio-cash-row" key={attempt.id}>
        <div><strong>Room {attempt.room}</strong><small>{timestamp(attempt.createdAt)} IST</small></div>
        <strong className="folio-cash-amount">{money(attempt.amountPaise)}</strong>
        <div className="folio-choices">
          <ConfirmCashButton attempt={attempt}
            onConfirmed={() => setNotice(`Recorded ${money(attempt.amountPaise)} cash for room ${attempt.room}.`)} />
          <button type="button" className="btn folio-secondary" onClick={async () => {
            if (await dispatch({ type: 'BILLING', action: { kind: 'cancel-attempt', id: attempt.id, method: 'cash' } })) {
              setNotice(`Dismissed the cash request for room ${attempt.room}.`);
            }
          }}>Dismiss request</button>
        </div>
      </li>)}
    </ul> : <p>No cash requests are awaiting confirmation.</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
