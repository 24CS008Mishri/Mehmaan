import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { digest } from './access';
import { withDatabase } from './database';
import { commitStayChanges, queueWelcomeEmail, retryGuestEmail } from './guest-mail-outbox';
import { dispatchGuestEmails } from './guest-mail-service';
import { renderGuestBillEmail } from './guest-bill-email';

afterEach(() => vi.unstubAllEnvs());

const stay = { id: 'stay-test', room: '1001', openedAt: '2026-12-05T04:30:00.000Z', guestEmail: 'guest@example.com' };
const checkout = '2026-12-06T04:30:00.000Z';
const line = { itemId: 'chai', name: 'Masala chai', quantity: 2, unitPaise: 2500 };
const charge = { id: 'charge-12345678', orderId: '12345678-a', stayId: stay.id, lines: [line], amountPaise: 5000,
  createdAt: stay.openedAt, status: 'paid' as const, paymentId: 'payment-1' };
const payment = { id: 'payment-1', stayId: stay.id, room: stay.room, method: 'cash' as const, chargeIds: [charge.id],
  amountPaise: 5000, purpose: 'folio' as const, status: 'paid' as const, createdAt: checkout, paidAt: checkout, receipt: 'CASH-123' };

test('embeds the welcome QR and the immutable checkout bill, with private payload cleanup and idempotent retry', async () => {
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_DATABASE_URL', '');
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'mehmaan-mail-')), 'hotel.sqlite'));
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubEnv('PAL_EMAIL_FROM', 'Mehmaan <stay@example.com>');
  await withDatabase((doc) => {
    const now = Date.now();
    const code = 'example-test-code';
    const inviteHash = digest(code);
    const expiresAt = now + 10_000;
    const link = `https://hotel.example.com/guest#guest=${code}`;
    doc.invites = { [inviteHash]: { stayId: stay.id, room: stay.room, expiresAt } };
    doc.state.billing = { stays: { [stay.room]: stay }, charges: { [charge.id]: charge }, attempts: { [payment.id]: payment } };
    queueWelcomeEmail(doc, stay, { code, link, expiresAt, inviteHash }, now);
  });
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ id: 'welcome' }))
    .mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json({ id: 'checkout' }));
  await dispatchGuestEmails(send);
  const welcome = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(welcome.to).toEqual(['guest@example.com']);
  expect(welcome.text).toContain('https://hotel.example.com/guest#guest=example-test-code');
  expect(welcome.html).toContain('src="cid:mehmaan-guest-qr"');
  expect(welcome.html).toContain('href="https://hotel.example.com/guest#guest=example-test-code"');
  expect(welcome.attachments).toHaveLength(1);
  expect(welcome.attachments[0]).toMatchObject({ filename: 'mehmaan-room-1001-qr.png', content_id: 'mehmaan-guest-qr' });
  expect(Buffer.from(welcome.attachments[0].content, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

  await withDatabase((doc) => {
    const prior = doc.state.billing!;
    const next = { ...doc.state, billing: { ...prior, stays: { [stay.room]: { ...stay, checkedOutAt: checkout } } } };
    commitStayChanges(doc, next);
    commitStayChanges(doc, next);
    // Replace the live ledger entry after checkout to prove the outbox kept the finalized snapshot.
    doc.state.billing!.charges[charge.id] = { ...charge, lines: [{ ...line, name: 'Changed menu name' }] };
  });
  await dispatchGuestEmails(send);
  await withDatabase((doc) => {
    const jobs = Object.values(doc.guestEmails!);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ status: 'sent' });
    expect(jobs[0]).not.toHaveProperty('welcome');
    const final = jobs.find((job) => job.kind === 'checkout');
    expect(final).toMatchObject({ status: 'failed', bill: { charges: [{ lines: [line] }] } });
    expect(retryGuestEmail(doc, final!.id, Date.now())).toBe(true);
  });
  await dispatchGuestEmails(send);
  const receipt = JSON.parse(String(send.mock.calls[2][1]?.body));
  expect(receipt).not.toHaveProperty('attachments');
  expect(receipt.html).toContain('<table');
  expect(receipt.html).toContain('Masala chai');
  expect(receipt.html).toContain('CASH-123');
  expect(receipt.html).toContain('Final balance');
  expect(receipt.html).not.toContain('Changed menu name');
  expect(receipt.text).toContain('Masala chai');
  expect(receipt.text).toMatch(/Total paid: INR\s50\.00/);
  expect(receipt.text).toMatch(/Final balance: INR\s0\.00/);
  expect(send.mock.calls[2][1]?.headers).toEqual(send.mock.calls[1][1]?.headers);
  expect(send.mock.calls[2][1]?.body).toEqual(send.mock.calls[1][1]?.body);
  const sentBill = await withDatabase((doc) => Object.values(doc.guestEmails!).find(({ kind }) => kind === 'checkout'), false);
  expect(sentBill).toMatchObject({ status: 'sent' });
  expect(sentBill).not.toHaveProperty('bill');
});

test('formats checkout bills with no payments and escapes item names in HTML', () => {
  const billStay = { id: stay.id, room: stay.room, openedAt: stay.openedAt, checkedOutAt: checkout };
  const itemName = 'Masala chai & <biscuits>';
  const charges = [{ ...charge, status: 'room' as const, lines: [{ ...line, name: itemName }] }];
  const bill = renderGuestBillEmail({ stay: billStay, charges, payments: [] });
  expect(bill.html).toContain('Masala chai &amp; &lt;biscuits&gt;');
  expect(bill.html).toContain('No payments recorded');
  expect(bill.text).toContain(itemName);
  expect(bill.text).toMatch(/Final balance: INR\s50\.00/);
  expect(renderGuestBillEmail({ stay: billStay, charges: [], payments: [] }).html).toContain('No posted charges');
});
