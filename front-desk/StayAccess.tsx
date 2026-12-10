'use client';

import { hasDeliveryRoute } from '../ROS2 Simulation/phase4b/routes';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { formatINR, outstanding, stayCharges } from '../lib/billing';
import { guestInviteCode, guestInviteLink } from '../lib/pal/guest-links';
import { useStore } from '../lib/store';
import { useGuestInviteHash } from './useGuestInviteHash';
import GuestEmailActivity from './GuestEmailActivity';

const signInRoles = { guest: 'Guest', reception: 'Reception', worker: 'Worker' } as const;
type SignInRole = keyof typeof signInRoles;
type Invite = { room: string; code: string; expiresAt?: number; guestOrigin?: string; sharedDatabase?: boolean };

async function access(body: { op: string; room?: string; stayId?: string; username?: string; password?: string; code?: string; email?: string; id?: string }) {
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
      {hotel && <Link href="/" className="folio-link">Go to sign-in</Link>}
    </section>
  </main>;
}

export function StaySignIn({ inviteCode }: { inviteCode?: string } = {}) {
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
    if (!result.error) { window.location.replace('/'); return; }
    setIssue(result.error);
    setBusy(false);
  }

  return <main className="stay-access-shell folio">
    <section className="folio-card folio-flow stay-sign-in" aria-labelledby="access-title">
    <header className="stay-access-heading">
      <div className="ops-brand"><span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan</div>
      <h1 id="access-title">{signInRoles[role]} sign-in</h1>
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
      else window.location.replace('/');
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
  const { state } = useStore();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [invite, setInvite] = useState<Invite>();
  const [issuance, setIssuance] = useState<{ room: string; stayId?: string; email?: string }>();
  const [checkout, setCheckout] = useState<{ room: string; stayId: string; email?: string }>();
  const emailInput = useRef<HTMLInputElement>(null);
  const checkoutHeading = useRef<HTMLHeadingElement>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const rooms = Object.values(state.billing?.stays ?? {}).sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  const vacant = rooms.filter(({ checkedOutAt }) => checkedOutAt).length;
  const visible = rooms.filter(({ room, checkedOutAt }) => room.includes(search.trim()) &&
    (filter === 'all' || Boolean(checkedOutAt) === (filter === 'vacant')));

  useEffect(() => { if (checkout) checkoutHeading.current?.focus(); }, [checkout]);
  useEffect(() => { if (issuance) emailInput.current?.focus(); }, [issuance]);

  async function update(op: string, room: string, stayId?: string, email?: string): Promise<boolean> {
    setBusy(true);
    setIssue('');
    setNotice('');
    const result = await access({ op, room, stayId, email });
    setBusy(false);
    if (result.error) setIssue(result.error);
    else if (result.code) {
      setIssuance(undefined);
      setInvite({ room, code: result.code, expiresAt: result.expiresAt, guestOrigin: result.guestOrigin, sharedDatabase: result.sharedDatabase });
    }
    else if (op === 'add-room') setNotice(`Room ${room} added.`);
    else if (op === 'close-stay') {
      setCheckout(undefined);
      if (invite?.room === room) setInvite(undefined);
      setNotice(`Room ${room} checked out.`);
    }
    return !result.error;
  }

  return <div className="ops-delivery-sections folio">
    <div className="ops-stats stay-summary" aria-label="Room occupancy">
      {[['Rooms', rooms.length], ['Occupied', rooms.length - vacant], ['Vacant', vacant]].map(([label, count]) =>
        <div className="ops-panel ops-stat" key={label}><div className="ops-stat-label">{label}</div><div className="ops-stat-value">{count}</div></div>)}
    </div>
    <section className="ops-panel stay-panel" aria-label="Manage rooms">
    <form className="stay-actions" onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const room = String(new FormData(form).get('room') ?? '');
      if (await update('add-room', room)) form.reset();
    }}>
      <div className="field"><label htmlFor="new-room">Room number</label>
        <input className="input" id="new-room" name="room" inputMode="numeric" pattern="[0-9]{1,6}" maxLength={6} required />
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>Add room</button>
    </form>
    {issue && !checkout && !issuance && <p className="stay-form-error" role="alert">{issue}</p>}
    {notice && <p role="status">{notice}</p>}
    </section>
    {issuance && <section className="folio-card folio-flow" aria-label={`Guest email for room ${issuance.room}`}>
      <h2>{issuance.stayId ? 'Issue guest code' : 'Check in'} for room {issuance.room}</h2>
      <form className="folio-flow" onSubmit={(event) => {
        event.preventDefault();
        const email = String(new FormData(event.currentTarget).get('email') ?? '');
        void update(issuance.stayId ? 'guest-invite' : 'check-in', issuance.room, issuance.stayId, email);
      }}>
        <div className="field">
          <label htmlFor="stay-guest-email">Guest email</label>
          <input className="input" id="stay-guest-email" name="email" type="email" autoComplete="email" required maxLength={254}
            ref={emailInput} defaultValue={issuance.email} />
        </div>
        <div className="ops-delivery-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>{issuance.stayId ? 'Send new invite' : 'Check in and send email'}</button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setIssuance(undefined); setIssue(''); }}>Cancel</button>
        </div>
        {issue && <p className="stay-form-error" role="alert">{issue}</p>}
      </form>
    </section>}
    {invite && <GuestInvite key={invite.code} {...invite} onClose={() => setInvite(undefined)} />}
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
      </div>
    {visible.length ? <div className="ops-table" tabIndex={0} aria-label="Room directory table"><table className="table">
      <thead><tr><th scope="col">Room</th><th scope="col">Status</th><th scope="col">Robot route</th><th scope="col">Room balance</th><th scope="col">Actions</th></tr></thead>
      <tbody>{visible.map((stay) => {
        const charges = stayCharges(state.billing, stay.id);
        const awaitingChoice = charges.some(({ status }) => status === 'choice');
        return <tr key={stay.room}>
        <td>{stay.room}</td><td><span className={`tag ${stay.checkedOutAt ? 'tag-neutral' : 'tag-accent'}`}>{stay.checkedOutAt ? 'Vacant' : 'Occupied'}</span></td>
        <td>{state.hotelSimulation && hasDeliveryRoute(stay.room) ? 'Configured' : 'Route needed'}</td>
        <td>{stay.checkedOutAt ? '—' : <>
          <Link className="folio-link" href={`?tab=accounting&ledgerRoom=${encodeURIComponent(stay.room)}`}
            aria-label={`Open room ${stay.room} account`}>{formatINR(outstanding(charges))}</Link>
          {awaitingChoice && <small className="ops-record-meta">Payment choice pending</small>}
        </>}</td>
        <td>{stay.checkedOutAt ? <button type="button" className="btn btn-secondary" disabled={busy}
          onClick={() => { setIssue(''); setCheckout(undefined); setIssuance({ room: stay.room }); }}>Check in</button> : <>
          <div className="ops-delivery-actions"><button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => { setIssue(''); setCheckout(undefined); setIssuance({ room: stay.room, stayId: stay.id, email: stay.guestEmail }); }}>Issue guest code</button>{' '}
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
