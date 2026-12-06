'use client';

import { useState } from 'react';
import { useStore } from '../lib/store';

const labels = { queued: 'Queued', sending: 'Sending', sent: 'Sent', failed: 'Failed', cancelled: 'Cancelled' } as const;

export default function GuestEmailActivity({ onRetry }: { onRetry: (id: string) => Promise<string | undefined> }) {
  const { guestEmails, emailConfigured } = useStore();
  const [retrying, setRetrying] = useState<string>();
  const [issue, setIssue] = useState('');

  async function retry(id: string) {
    setRetrying(id);
    setIssue(await onRetry(id) ?? '');
    setRetrying(undefined);
  }

  return <section className="ops-panel stay-panel" aria-labelledby="guest-emails-title">
    <h2 className="card-title" id="guest-emails-title">Guest emails</h2>
    {!emailConfigured && <p>Emails will queue until a sender and email provider key are configured.</p>}
    {issue && <p className="stay-form-error" role="alert">{issue}</p>}
    {guestEmails.length ? <div className="ops-table" tabIndex={0} aria-label="Recent guest emails">
      <table className="table">
        <thead><tr><th scope="col">Room</th><th scope="col">Email</th><th scope="col">Recipient</th><th scope="col">Status</th></tr></thead>
        <tbody>{guestEmails.map(({ id, room, kind, to, status, failure }) => <tr key={id}>
          <td>{room}</td><td>{kind === 'welcome' ? 'Welcome and QR' : 'Thank you and bill'}</td>
          <td className="ops-order-id">{to}</td>
          <td><span className={`tag ${status === 'sent' ? 'tag-accent' : status === 'failed' ? 'tag-accent-2' : 'tag-neutral'}`}>
            {labels[status]}</span>
            {status === 'failed' && <>
              {failure && <small className="ops-record-meta">{failure}</small>}
              <button type="button" className="folio-link" disabled={!emailConfigured || Boolean(retrying)}
                onClick={() => void retry(id)}>{retrying === id ? 'Queuing…' : 'Retry email'}</button>
            </>}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : <p>No guest emails yet.</p>}
  </section>;
}
