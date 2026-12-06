import QRCode from 'qrcode';
import { withDatabase } from './database';
import { renderGuestBill } from './guest-bill-pdf';
import { claimGuestEmail, finishGuestEmail, type GuestEmailJob } from './guest-mail-outbox';

export function guestMailSettings() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.PAL_EMAIL_FROM?.trim();
  return key && from ? { key, from } : undefined;
}

class SendFailure extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

export async function guestEmailMessage(job: GuestEmailJob) {
  if (job.kind === 'welcome' && job.welcome) {
    const { code, link } = job.welcome;
    const { hostname } = new URL(link);
    if (['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new SendFailure('The guest link uses localhost. Open Reception at a guest-accessible address and issue a fresh invitation.', false);
    }
    const qr = await QRCode.toBuffer(link, { width: 384, margin: 4, errorCorrectionLevel: 'M' });
    return { subject: `Welcome to Mehmaan | Room ${job.room}`,
      text: `Welcome to Mehmaan!\n\nYour room is ${job.room}. Scan the attached QR code or open this link:\n${link}\n\nYou can also enter this check-in code: ${code}\n\nThe invitation can be used once and expires within 24 hours of issue.`,
      attachments: [{ filename: `mehmaan-room-${job.room}-qr.png`, content: qr.toString('base64') }] };
  }
  if (job.kind === 'checkout' && job.bill) {
    const pdf = await renderGuestBill(job.bill);
    return { subject: `Thank you for staying at Mehmaan | Room ${job.room}`,
      text: `Thank you for staying at Mehmaan. Your final itemized room statement for room ${job.room} is attached. We hope to welcome you again.`,
      attachments: [{ filename: `mehmaan-room-${job.room}-bill.pdf`, content: pdf.toString('base64') }] };
  }
  throw new SendFailure('The email attachment is no longer available.', false);
}

export async function dispatchGuestEmails(send: typeof fetch = fetch) {
  const settings = guestMailSettings();
  if (!settings) return;
  for (let index = 0; index < 3; index++) {
    const job = await withDatabase((doc) => claimGuestEmail(doc));
    if (!job) return;
    let failure: { message: string; retryable: boolean } | undefined;
    try {
      const message = await guestEmailMessage(job);
      const response = await send('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `guest-email/${job.id}` },
        body: JSON.stringify({ from: settings.from, to: [job.to], ...message }),
      });
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        throw new SendFailure(retryable ? 'The email service is temporarily unavailable.' :
          'The email service rejected the message. Check the sender configuration and provider logs.', retryable);
      }
    } catch (error) {
      failure = error instanceof SendFailure ? { message: error.message, retryable: error.retryable } :
        { message: 'Email preparation or delivery could not be completed.', retryable: true };
    }
    await withDatabase((doc) => finishGuestEmail(doc, job, failure));
  }
}
