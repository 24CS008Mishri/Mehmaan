import PDFDocument from 'pdfkit';
import { resolve } from 'node:path';
import { chargeTotal, outstanding } from '../billing';
import type { GuestBill } from './guest-mail-outbox';

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const amount = (paise: number) => `INR ${money.format(paise / 100)}`;
const time = (value?: string) => value && Number.isFinite(Date.parse(value)) ? `${date.format(new Date(value))} IST` : 'Unavailable';

function fontRuns(label: string, regular: string) {
  const runs: { font: string; text: string }[] = [];
  for (const char of label) {
    const previous = runs.at(-1);
    const font = /\p{Script=Devanagari}/u.test(char) ? 'Devanagari' : /\p{Script=Gujarati}/u.test(char) ? 'Gujarati' :
      /[\p{Mark}\u200c\u200d]/u.test(char) ? previous?.font ?? regular : regular;
    if (previous?.font === font) previous.text += char;
    else runs.push({ font, text: char });
  }
  return runs;
}

export async function renderGuestBill(bill: GuestBill): Promise<Buffer> {
  const { stay, charges, payments } = bill;
  const createdAt = new Date(stay.checkedOutAt ?? stay.openedAt ?? 0);
  const pdf = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true,
    info: { Title: `Mehmaan room ${stay.room} bill`, Author: 'Mehmaan', CreationDate: createdAt } });
  pdf.registerFont('Devanagari', resolve('assets/bill-fonts/NotoSansDevanagari-Regular.ttf'));
  pdf.registerFont('Gujarati', resolve('assets/bill-fonts/NotoSansGujarati-Regular.ttf'));
  const content = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  const left = 48;
  const width = pdf.page.width - left * 2;
  const numberWidth = 115;
  const detailWidth = width - numberWidth - 18;
  const ink = '#292548';
  const muted = '#615c73';

  function section(label: string) {
    if (pdf.y > pdf.page.height - 145) pdf.addPage();
    pdf.font('Helvetica-Bold').fontSize(14).fillColor(ink).text(label, left, undefined, { width });
    pdf.moveDown(0.45);
  }

  function row(label: string, value: string, strong = false) {
    const regular = strong ? 'Helvetica-Bold' : 'Helvetica';
    const runs = fontRuns(label, regular);
    pdf.fontSize(10).fillColor(ink);
    const height = Math.max(14, ...[...new Set(runs.map(({ font }) => font))]
      .map((font) => pdf.font(font).heightOfString(label, { width: detailWidth })));
    if (pdf.y + height + 18 > pdf.page.height - 70) {
      pdf.addPage();
      pdf.fillColor(ink);
    }
    const y = pdf.y;
    for (const [index, run] of runs.entries()) {
      pdf.font(run.font);
      const options = { width: detailWidth, continued: index < runs.length - 1 };
      if (index === 0) pdf.text(run.text, left, y, options);
      else pdf.text(run.text, options);
    }
    const labelBottom = pdf.y;
    pdf.font(regular).text(value, left + width - numberWidth, y, { width: numberWidth, align: 'right' });
    pdf.y = Math.max(labelBottom, pdf.y) + 9;
    pdf.moveTo(left, pdf.y - 5).lineTo(left + width, pdf.y - 5).strokeColor('#e6e1eb').lineWidth(0.5).stroke();
  }

  pdf.font('Helvetica-Bold').fontSize(27).fillColor(ink).text('Mehmaan');
  pdf.moveDown(0.3).fontSize(16).text(`Room ${stay.room} statement`);
  pdf.moveDown(0.7).font('Helvetica').fontSize(10).fillColor(muted);
  pdf.text(`Stay reference ${stay.id}`, { width });
  pdf.text(`Check-in ${time(stay.openedAt)}`, { width });
  pdf.text(`Checkout ${time(stay.checkedOutAt)}`, { width });
  pdf.moveDown(1.4);

  section('Itemized charges');
  if (!charges.length) row('No posted charges', amount(0));
  for (const charge of charges) {
    for (const line of charge.lines) {
      row(`${line.name} | ${line.quantity} x ${amount(line.unitPaise)} | Order ${charge.orderId.slice(0, 8)}`,
        amount(line.quantity * line.unitPaise));
    }
  }
  pdf.moveDown(0.8);
  section('Payments');
  if (!payments.length) row('No payments recorded', amount(0));
  for (const payment of payments) {
    row(`${payment.method === 'cash' ? 'Cash' : 'Online'} | ${time(payment.paidAt)}${payment.receipt ? ` | Receipt ${payment.receipt}` : ''}`,
      amount(payment.amountPaise));
  }
  pdf.moveDown(0.8);
  section('Summary');
  row('Total charges', amount(chargeTotal(charges)));
  row('Total paid', amount(payments.reduce((sum, payment) => sum + payment.amountPaise, 0)));
  row('Final balance', amount(outstanding(charges)), true);

  const { count } = pdf.bufferedPageRange();
  for (let page = 0; page < count; page++) {
    pdf.switchToPage(page);
    const bottom = pdf.page.margins.bottom;
    // The footer sits outside the normal text area without creating another page.
    pdf.page.margins.bottom = 0;
    pdf.font('Helvetica').fontSize(9).fillColor(muted)
      .text(`Mehmaan | Room ${stay.room} | ${page + 1} / ${count}`, left, pdf.page.height - 42,
        { width, align: 'right', lineBreak: false });
    pdf.page.margins.bottom = bottom;
  }
  pdf.end();
  return content;
}
