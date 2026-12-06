import { chargeTotal, outstanding } from '../billing';
import type { GuestBill } from './guest-mail-outbox';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', currencyDisplay: 'code' });
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const amount = (paise: number) => money.format(paise / 100);
const time = (value?: string) => value && Number.isFinite(Date.parse(value)) ? `${date.format(new Date(value))} IST` : 'Unavailable';

export const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function table(title: string, columns: string[], rows: string[][], empty: string) {
  const cellStyle = 'padding:6px 8px;border-bottom:1px solid #dedbe5;text-align:left;vertical-align:top';
  const header = columns.map((column) => `<th scope="col" style="${cellStyle};background-color:#f3f1f6">${escapeHtml(column)}</th>`).join('');
  const cells = rows.map((row) => `<tr>${row.map((value) => `<td style="${cellStyle}">${escapeHtml(value)}</td>`).join('')}</tr>`).join('');
  return `<h2>${title}</h2>
<table style="border-collapse:collapse;width:100%;max-width:560px" aria-label="${title}">
<thead><tr>${header}</tr></thead>
<tbody>${cells || `<tr><td colspan="${columns.length}" style="${cellStyle}">${empty}</td></tr>`}</tbody>
</table>`;
}

export function renderGuestBillEmail({ stay, charges, payments }: GuestBill) {
  const chargeRows = charges.flatMap((charge) => charge.lines.map((line) => [
    line.name, String(line.quantity), amount(line.unitPaise), amount(line.quantity * line.unitPaise),
  ]));
  const paymentRows = payments.map((payment) => [
    payment.method === 'cash' ? 'Cash' : 'Online', time(payment.paidAt), payment.receipt || '—', amount(payment.amountPaise),
  ]);
  const summary = [
    ['Total charges', amount(chargeTotal(charges))],
    ['Total paid', amount(payments.reduce((sum, payment) => sum + payment.amountPaise, 0))],
    ['Final balance', amount(outstanding(charges))],
  ];
  const intro = 'Thank you for staying at Mehmaan. Here is your final room bill.';
  const stayDetails = [
    `Room ${stay.room}`, `Stay reference ${stay.id}`, `Check-in ${time(stay.openedAt)}`, `Checkout ${time(stay.checkedOutAt)}`,
  ];
  const chargeColumns = ['Item', 'Qty', 'Unit price', 'Amount'];
  const paymentColumns = ['Method', 'Paid at', 'Receipt', 'Amount'];
  const noCharges = 'No posted charges';
  const noPayments = 'No payments recorded';
  return {
    html: `<h1>Your Mehmaan bill</h1>
<p>${intro}</p>
<p>${stayDetails.map(escapeHtml).join('<br>')}</p>
${table('Itemized charges', chargeColumns, chargeRows, noCharges)}
${table('Payments', paymentColumns, paymentRows, noPayments)}
${table('Summary', ['Description', 'Amount'], summary, '')}`,
    text: [intro, stayDetails.join('\n'),
      ['Itemized charges', ...(chargeRows.length ? [chargeColumns, ...chargeRows].map((row) => row.join(' | ')) : [noCharges])].join('\n'),
      ['Payments', ...(paymentRows.length ? [paymentColumns, ...paymentRows].map((row) => row.join(' | ')) : [noPayments])].join('\n'),
      ['Summary', ...summary.map(([label, total]) => `${label}: ${total}`)].join('\n'),
    ].join('\n\n'),
  };
}
