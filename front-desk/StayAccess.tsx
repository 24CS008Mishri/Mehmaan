'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { formatINR, outstanding, stayCharges } from '../lib/billing';
import { guestInviteCode, guestInviteLink } from '../lib/pal/guest-links';
import { useStore } from '../lib/store';
import { useGuestInviteHash } from './useGuestInviteHash';
import GuestEmailActivity from './GuestEmailActivity';
import CanonicalHotelView from './CanonicalHotelView';
import Housekeeping from './Housekeeping';
import type { RoomCommand } from '../lib/hotel/lifecycle';
import { floors, occupancy, roomFloor, rooms as roomIds, vacantRoom, type FloorId } from '../lib/hotel/layout';

const signInRoles = { guest: 'Guest', reception: 'Reception', worker: 'Worker' } as const;
type SignInRole = keyof typeof signInRoles;
type Invite = { room: string; code: string; expiresAt?: number; guestOrigin?: string; sharedDatabase?: boolean };

async function access(body: { op: string; room?: string; stayId?: string; username?: string; password?: string; code?: string; email?: string; id?: string; destination?: string; reservation?: string }) {
  try {
    const response = await fetch('/api/pal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data: Partial<Omit<Invite, 'room'>> & { error?: string } = await response.json();
    return response.ok ? data : { error: data.error ?? 'The request could not be completed.' };
  } catch { return { error: 'Could not reach the hotel server. Try again.' }; }
}

export function GuestInviteSignIn({ hotel }: { hotel: boolean }) {
  const hash = useGuestInviteHash();
  const code = guestInviteCode(hash ?? '');
  if (hotel && hash === null) return <main className="stay-access-shell" role="status">Opening guest sign-in…</main>;
  if (hotel && code) return <StaySignIn key={code} inviteCode={code} />;
  return <main className="stay-access-shell folio">
    <section className="folio-card folio-flow stay-sign-in" aria-labelledby="access-title">
      <h1 id="access-title">Guest sign-in</h1>
      <p role="alert">{hotel ? 'This guest link is incomplete. Ask Reception for a fresh QR code or enter your check-in code.' :
        'This address is running the demo. Ask Reception for the guest sign-in address for your stay.'}</p>
      {hotel && <Link href="/login" className="folio-link">Go to sign-in</Link>}
    </section>
  </main>;
}

export function StaySignIn({ inviteCode, ended }: { inviteCode?: string; ended?: boolean } = {}) {
  const [role, setRole] = useState<SignInRole>('guest');
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const credential = String(form.get('credential') ?? '');
    const result = await access(role === 'guest' ? { op: 'guest-login', code: credential } :
      { op: `${role}-login`, password: credential, ...(role === 'worker' && { username: String(form.get('username')) }) });
    if (!result.error) { window.location.replace('/login'); return; }
    setIssue(result.error);
    setBusy(false);
  }

  return <main className="stay-access-shell folio">
    <section className="folio-card folio-flow stay-sign-in" aria-labelledby="access-title">
    <header className="stay-access-heading">
      <div className="ops-brand"><span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan</div>
      <h1 id="access-title">{signInRoles[role]} sign-in</h1>
      {ended && <p role="status">Your guest session has ended. Use a new check-in code to sign in again.</p>}
      {role === 'guest' && <p>{inviteCode ? 'Sign in to open the stay from this invitation.' : 'Enter the check-in code issued by Reception.'}</p>}
    </header>
    {!inviteCode && <div className="ops-role-switch stay-access-roles" role="group" aria-label="Sign-in role">
      {(Object.keys(signInRoles) as SignInRole[]).map((option) =>
        <button key={option} type="button" className="btn btn-secondary" aria-label={`${signInRoles[option]} sign-in`}
          aria-pressed={role === option} disabled={busy} onClick={() => { setRole(option); setIssue(''); }}>
          {signInRoles[option]}
        </button>)}
    </div>}
    <form className="folio-flow" key={role} onSubmit={signIn} aria-busy={busy}>
      {role === 'worker' && <>
        <div className="field"><label htmlFor="worker-username">Worker username</label>
          <input className="input" id="worker-username" name="username" autoComplete="username" required maxLength={40} />
        </div>
      </>}
      <div className="field"><label htmlFor="stay-credential">{role === 'guest' ? 'Check-in code' : `${signInRoles[role]} password`}</label>
        <input className="input" id="stay-credential" name="credential" type="password" required maxLength={512}
          defaultValue={role === 'guest' ? inviteCode : undefined} autoComplete={role === 'guest' ? 'one-time-code' : 'current-password'} />
      </div>
      {issue && <p className="stay-form-error" role="alert">{issue}</p>}
      <button className="btn folio-primary folio-gradient" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    </section>
  </main>;
}

export function SignOut() {
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  return <>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => {
      setBusy(true);
      const result = await access({ op: 'sign-out' });
      if (result.error) { setIssue(result.error); setBusy(false); }
      else window.location.replace('/login');
    }}>{busy ? 'Signing out…' : 'Sign out'}</button>
    {issue && <span role="alert">{issue}</span>}
  </>;
}

function GuestInvite({ room, code, expiresAt, guestOrigin, sharedDatabase, onClose }: Invite & { onClose: () => void }) {
  const [message, setMessage] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const { url, localOnly } = guestInviteLink(code, window.location.origin, guestOrigin, sharedDatabase);
  const link = url.href;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

  useEffect(() => { heading.current?.focus(); }, []);

  async function copy(value: string, field: HTMLInputElement | null, name: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`${name} copied.`);
    } catch {
      field?.focus();
      field?.select();
      setMessage(`The ${name.toLowerCase()} is selected for copying.`);
    }
  }

  return <section className="folio-card folio-flow stay-invite" aria-labelledby="stay-invite-title">
    <header className="stay-panel-heading"><h2 className="card-title" id="stay-invite-title" ref={heading} tabIndex={-1}>Guest access for room {room}</h2>
      <button type="button" className="folio-link" onClick={onClose}>Close</button>
    </header>
    <p>The code, link, and QR all open the same one-time guest sign-in. {expiresAt ? `Expires ${new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
    }).format(expiresAt)} IST.` : 'Expires in 24 hours.'}</p>
    <div className="stay-invite-body">
      <div className="folio-flow">
        <div className="stay-copy-row">
          <div className="field"><label htmlFor="issued-code">Guest check-in code for room {room}</label>
            <input className="input stay-token" id="issued-code" ref={codeField} value={code} readOnly onFocus={(event) => event.currentTarget.select()} />
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void copy(code, codeField.current, 'Code')}>Copy code</button>
        </div>
        <div className="stay-copy-row">
          <div className="field"><label htmlFor="issued-link">Guest sign-in link</label>
            <input className="input stay-token" id="issued-link" ref={linkField} value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void copy(link, linkField.current, 'Link')}>Copy link</button>
        </div>
        {localOnly && <p role="status">This QR uses Reception’s address because the stay is stored locally. To issue an invite for the hosted app, open Reception there or connect both apps to the same database.</p>}
        {loopback && <p>For guests scanning from another device, open Reception using an address their phones can reach.</p>}
      </div>
      <figure className="stay-invite-qr">
        <QRCodeSVG value={link} size={180} level="M" marginSize={4} role="img" aria-label={`Guest sign-in QR code for room ${room}`} />
        <figcaption>Scan to open guest sign-in</figcaption>
      </figure>
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}

export function Rooms() {
  const { state, roomOperations, request } = useStore();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [invite, setInvite] = useState<Invite>();
  const [issuance, setIssuance] = useState<{ room: string; stayId?: string; email?: string; reservation?: string }>();
  const [checkout, setCheckout] = useState<{ room: string; stayId: string; email?: string }>();
  const [transfer, setTransfer] = useState<{ room: string; stayId: string }>();
  const emailInput = useRef<HTMLInputElement>(null);
  const checkoutHeading = useRef<HTMLHeadingElement>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [floor, setFloor] = useState<FloorId | 'all'>('all');
  const [showHotel, setShowHotel] = useState(false);
  const [reservationRoom, setReservationRoom] = useState<string>();
  const stays = state.billing?.stays ?? {};
  const { rooms, formerRooms } = state.roomDirectory ?? { rooms: [], formerRooms: [] };
  const available = new Set(rooms.map(stay => stay.room));
  const totals = occupancy(stays);
  const displayedRooms = [...new Map([...rooms, ...formerRooms, ...roomIds.map(id => stays[id] ?? vacantRoom(id))]
    .map(stay => [stay.room, stay])).values()];
  const status = Object.fromEntries(displayedRooms.map(stay => [stay.room,
    roomOperations?.rooms.find(room => room.room === stay.room)?.status ?? (stay.checkedOutAt ? 'available' : 'occupied')]));
  const visible = displayedRooms.filter(({ room, checkedOutAt }) => room.includes(search.trim()) &&
    (floor === 'all' || roomFloor(room)?.id === floor) &&
    (filter === 'all' || Boolean(checkedOutAt) === (filter === 'vacant')));

  useEffect(() => { if (checkout) checkoutHeading.current?.focus(); }, [checkout]);
  useEffect(() => { if (issuance) emailInput.current?.focus(); }, [issuance]);

  async function update(op: string, room: string, stayId?: string, email?: string, destination?: string, reservation?: string): Promise<boolean> {
    setBusy(true);
    setIssue('');
    setNotice('');
    const result = await access({ op, room, stayId, email, destination, reservation });
    setBusy(false);
    if (result.error) setIssue(result.error);
    else if (result.code) {
      setIssuance(undefined);
      setInvite({ room, code: result.code, expiresAt: result.expiresAt, guestOrigin: result.guestOrigin, sharedDatabase: result.sharedDatabase });
    }
    else if (op === 'close-stay') {
      setCheckout(undefined);
      if (invite?.room === room) setInvite(undefined);
      setNotice(`Room ${room} checked out.`);
    } else if (op === 'transfer-stay') {
      setTransfer(undefined);
      setNotice(`Stay transferred to room ${destination}.`);
    }
    return !result.error;
  }

  async function changeRoom(command: RoomCommand) {
    setBusy(true);
    setIssue('');
    const response = await request({ op: 'room-operation', command });
    setBusy(false);
    if (response.error) setIssue(response.error);
    else setReservationRoom(undefined);
  }

  return <div className="ops-delivery-sections folio">
    <div className="ops-stats stay-summary" aria-label="Room occupancy">
      {[['Rooms', totals.capacity], ['Occupied', totals.occupied], ['Available', rooms.filter(stay => status[stay.room] === 'available').length], ['Occupancy', totals.percent + '%']].map(([label, count]) =>
        <div className="ops-panel ops-stat" key={label}><div className="ops-stat-label">{label}</div><div className="ops-stat-value">{count}</div></div>)}
    </div>
    <section className="ops-panel stay-panel" aria-label="Manage rooms">
    <button type="button" className="btn btn-secondary" aria-expanded={showHotel}
      onClick={() => setShowHotel(!showHotel)}>{showHotel ? 'Hide hotel view' : 'Open hotel view'}</button>
    {showHotel && <CanonicalHotelView status={status} onManage={room => { setFloor(roomFloor(room)!.id); setSearch(room); setFilter('all'); }} />}
    <p role="status">{state.hotelSimulation
      ? rooms.length ? 'Room directory synced with ROS 2.' : 'Waiting for a room list from ROS 2.'
      : 'Room directory loaded from the hotel layout.'}</p>
    {issue && !checkout && !issuance && <p className="stay-form-error" role="alert">{issue}</p>}
    {notice && <p role="status">{notice}</p>}
    </section>
    <Housekeeping />
    {reservationRoom && <section className="folio-card folio-flow" aria-label={`Reserve room ${reservationRoom}`}>
      <h2>Reserve room {reservationRoom}</h2>
      <form className="stay-actions" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void changeRoom({ op: 'reserve', room: reservationRoom, id: crypto.randomUUID(),
          arrival: Date.parse(String(fields.get('arrival')) + '+05:30'), departure: Date.parse(String(fields.get('departure')) + '+05:30') });
      }}>
        <label>Arrival (India time) <input className="input" name="arrival" type="datetime-local" required /></label>
        <label>Departure (India time) <input className="input" name="departure" type="datetime-local" required /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>Confirm reservation</button>
        <button type="button" className="btn btn-secondary" onClick={() => setReservationRoom(undefined)}>Cancel</button>
      </form>
    </section>}
    {issuance && <section className="folio-card folio-flow" aria-label={`Guest email for room ${issuance.room}`}>
      <h2>{issuance.stayId ? 'Issue guest code' : 'Check in'} for room {issuance.room}</h2>
      <form className="folio-flow" onSubmit={(event) => {
        event.preventDefault();
        const email = String(new FormData(event.currentTarget).get('email') ?? '');
        void update(issuance.stayId ? 'guest-invite' : 'check-in', issuance.room, issuance.stayId, email, undefined, issuance.reservation);
      }}>
        <div className="field">
          <label htmlFor="stay-guest-email">Guest email</label>
          <input className="input" id="stay-guest-email" name="email" type="email" autoComplete="email" required maxLength={254}
            ref={emailInput} defaultValue={issuance.email} />
        </div>
        <div className="ops-delivery-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !available.has(issuance.room)}>{issuance.stayId ? 'Send new invite' : 'Check in and send email'}</button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setIssuance(undefined); setIssue(''); }}>Cancel</button>
        </div>
        {issue && <p className="stay-form-error" role="alert">{issue}</p>}
      </form>
    </section>}
    {invite && <GuestInvite key={invite.code} {...invite} onClose={() => setInvite(undefined)} />}
    {transfer && <section className="folio-card folio-flow" aria-label="Transfer guest stay">
      <h2>Transfer stay from room {transfer.room}</h2>
      <form className="stay-actions" onSubmit={event => {
        event.preventDefault();
        const destination = String(new FormData(event.currentTarget).get('destination'));
        void update('transfer-stay', transfer.room, transfer.stayId, undefined, destination);
      }}>
        <label>Available destination <select className="input" name="destination" required>
          <option value="">Choose a room</option>
          {rooms.filter(stay => status[stay.room] === 'available' && stay.room !== transfer.room).map(stay => <option key={stay.room} value={stay.room}>{stay.room}</option>)}
        </select></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>Confirm transfer</button>
        <button type="button" className="btn btn-secondary" onClick={() => { setTransfer(undefined); setIssue(''); }}>Cancel</button>
      </form>
    </section>}
    {checkout && <section className="folio-card folio-flow" aria-label={`Confirm checkout for room ${checkout.room}`}>
      <h2 ref={checkoutHeading} tabIndex={-1}>Check out room {checkout.room}?</h2>
      <p>The stay’s guest access will end immediately.{checkout.email ? ` The final bill will be emailed to ${checkout.email}.` : ' This stay has no guest email.'}</p>
      <div className="ops-delivery-actions">
        <button type="button" className="btn btn-primary" disabled={busy}
          onClick={() => void update('close-stay', checkout.room, checkout.stayId)}>Confirm checkout</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setCheckout(undefined); setIssue(''); }}>Cancel</button>
      </div>
      {issue && <p className="stay-form-error" role="alert">{issue}</p>}
    </section>}
    <section className="ops-panel stay-panel" aria-label="Room directory">
      <div className="stay-actions">
        <div className="field"><label htmlFor="room-search">Find a room</label>
          <input className="input" id="room-search" type="search" inputMode="numeric" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="field"><label htmlFor="room-status">Occupancy</label>
          <select className="input" id="room-status" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All rooms</option><option value="occupied">Occupied</option><option value="vacant">Vacant</option>
          </select>
        </div>
        <div className="field"><label htmlFor="room-floor">Floor</label>
          <select className="input" id="room-floor" value={floor} onChange={event => setFloor(event.target.value as typeof floor)}>
            <option value="all">All floors</option>
            {floors.map(floor => <option value={floor.id} key={floor.id}>{floor.name}</option>)}
          </select>
        </div>
      </div>
    {visible.length ? <div className="ops-table" tabIndex={0} aria-label="Room directory table"><table className="table">
      <thead><tr><th scope="col">Room</th><th scope="col">Status</th><th scope="col">Robot route</th><th scope="col">Room balance</th><th scope="col">Actions</th></tr></thead>
      <tbody>{visible.map((stay) => {
        const charges = stayCharges(state.billing, stay.id);
        const awaitingChoice = charges.some(({ status }) => status === 'choice');
        return <tr key={stay.room}>
        <td>{stay.room}</td><td><span className={`tag ${stay.checkedOutAt ? 'tag-neutral' : 'tag-accent'}`}>{status[stay.room][0].toUpperCase() + status[stay.room].slice(1)}</span></td>
        <td>{!available.has(stay.room) ? 'Unavailable' : state.hotelSimulation ? 'Reported by ROS 2' : 'In hotel layout'}</td>
        <td>{stay.checkedOutAt ? '—' : <>
          <Link className="folio-link" href={`?tab=accounting&ledgerRoom=${encodeURIComponent(stay.room)}`}
            aria-label={`Open room ${stay.room} account`}>{formatINR(outstanding(charges))}</Link>
          {awaitingChoice && <small className="ops-record-meta">Payment choice pending</small>}
        </>}</td>
        <td>{stay.checkedOutAt ? <div className="ops-delivery-actions">
          {available.has(stay.room) && status[stay.room] === 'available' && <>
            <button type="button" className="btn btn-secondary" disabled={busy}
              onClick={() => { setIssue(''); setCheckout(undefined); setIssuance({ room: stay.room }); }}>Check in</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setReservationRoom(stay.room)}>Reserve</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void changeRoom({ op: 'maintenance', room: stay.room })}>Mark maintenance</button>
          </>}
          {status[stay.room] === 'maintenance' && <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => void changeRoom({ op: 'release-maintenance', room: stay.room, inspected: true })}>Confirm return to service</button>}
          {roomOperations?.reservations.filter(booking => booking.room === stay.room && booking.status === 'booked').map(booking =>
            <div className="stay-actions" key={booking.id}>
              <span>{new Date(booking.arrival).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} to {new Date(booking.departure).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
              <button type="button" className="btn btn-secondary" disabled={busy || !available.has(stay.room) || status[stay.room] !== 'reserved'}
                onClick={() => setIssuance({ room: stay.room, reservation: booking.id })}>Check in reservation</button>
              <button type="button" className="btn btn-secondary" disabled={busy}
                onClick={() => void changeRoom({ op: 'cancel-reservation', id: booking.id })}>Cancel reservation</button>
            </div>)}
        </div> : <>
          <div className="ops-delivery-actions">{available.has(stay.room) && <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => { setIssue(''); setCheckout(undefined); setIssuance({ room: stay.room, stayId: stay.id, email: stay.guestEmail }); }}>Issue guest code</button>}{' '}
          <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => { setIssue(''); setCheckout(undefined); setIssuance(undefined); setTransfer({ room: stay.room, stayId: stay.id }); }}>Transfer stay</button>{' '}
          <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => { setIssue(''); setIssuance(undefined); setCheckout({ room: stay.room, stayId: stay.id, email: stay.guestEmail }); }}>Check out</button></div>
        </>}</td>
        </tr>;
      })}</tbody>
    </table></div> : <p className="ops-empty">No rooms match these filters.</p>}
    </section>
    <GuestEmailActivity onRetry={async (id) => (await access({ op: 'retry-guest-email', id })).error} />
  </div>;
}
