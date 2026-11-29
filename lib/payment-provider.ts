import type { PaymentAttempt } from './billing';

export interface OnlinePaymentProvider {
  confirm(attempt: PaymentAttempt): Promise<{ attemptId: string; receipt: string }>;
}

export const demoPaymentProvider: OnlinePaymentProvider = {
  async confirm(attempt) {
    if (attempt.method !== 'online' || attempt.status !== 'pending') throw new Error('Payment attempt is inactive');
    return { attemptId: attempt.id, receipt: `DEMO-ONLINE-${attempt.id.replaceAll('-', '').toUpperCase()}` };
  },
};
