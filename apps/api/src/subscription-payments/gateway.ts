export type GatewaySession = { kind: 'created'; reference: string } | { kind: 'rejected' };

type GatewayAttempt = { attemptId: string; orderId: string };
type GatewayIdentity = GatewayAttempt & { provider: string; merchantScope: string; sessionReference: string };

export type VerifiedPayment = GatewayIdentity & {
  kind: 'paid';
  receiptReference: string;
  amount: bigint;
  unit: string;
  paidAt: Date | null;
};

export type GatewayVerification = { kind: 'pending' } | VerifiedPayment |
  (GatewayIdentity & { kind: 'failed' | 'cancelled' | 'expired' });

export interface PaymentGateway {
  readonly provider: string;
  readonly merchantScope: string;
  // Only a definitive rejection may release the order for another attempt.
  createSession(input: GatewayAttempt & { amountToman: bigint; signal: AbortSignal }): Promise<GatewaySession>;
  checkoutUrl(reference: string): string;
  // Query trusted provider state. Browser input and notifications are not evidence.
  verifyPayment(input: GatewayAttempt & { sessionReference: string | null; signal: AbortSignal }): Promise<GatewayVerification>;
}

export class PaymentGatewayConfigurationError extends Error {}

export function paymentGatewayFromEnvironment(env: NodeJS.ProcessEnv = process.env): PaymentGateway | undefined {
  if (!env.SUBSCRIPTION_PAYMENT_GATEWAY) return undefined;
  return mockPaymentSandbox(env).gateway;
}

export function mockPaymentSandbox(env: NodeJS.ProcessEnv) {
  if (env.SUBSCRIPTION_PAYMENT_GATEWAY !== 'mock' || (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test')) {
    throw new PaymentGatewayConfigurationError('Payment gateway configuration is unavailable in this environment.');
  }
  const provider = 'mock';
  const merchantScope = 'cin-plus-sandbox';
  const sessions = new Map<string, { orderId: string; amount: bigint; result: GatewayVerification }>();
  const gateway: PaymentGateway = {
    provider,
    merchantScope,
    async createSession({ attemptId, orderId, amountToman, signal }) {
      signal.throwIfAborted();
      const session = sessions.get(attemptId);
      if (session && (session.orderId !== orderId || session.amount !== amountToman)) {
        throw new Error('Mock payment correlation does not match the existing session.');
      }
      if (!session) sessions.set(attemptId, { orderId, amount: amountToman, result: { kind: 'pending' } });
      return { kind: 'created', reference: attemptId };
    },
    checkoutUrl(reference) {
      return 'https://checkout.cin-plus.test/payment/' + encodeURIComponent(reference);
    },
    async verifyPayment({ attemptId, signal }) {
      signal.throwIfAborted();
      return sessions.get(attemptId)?.result ?? { kind: 'pending' };
    },
  };
  return {
    gateway,
    // Trusted in-process test fixture. It is not exposed by the HTTP application.
    settle(attemptId: string, outcome: 'paid' | 'failed' | 'cancelled' | 'expired') {
      const session = sessions.get(attemptId);
      if (!session) throw new Error('Unknown mock session.');
      if (session.result.kind !== 'pending') throw new Error('Mock session is already settled.');
      const identity = { provider, merchantScope, attemptId, orderId: session.orderId, sessionReference: attemptId };
      session.result = outcome === 'paid' ? {
        ...identity, kind: 'paid', receiptReference: 'receipt-' + attemptId, amount: session.amount,
        unit: 'toman', paidAt: new Date(),
      } : { ...identity, kind: outcome };
    },
  };
}

export async function callGateway<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // Settle timeout first, even if abort synchronously settles the adapter promise.
        reject(new Error('Payment gateway timed out.'));
        controller.abort();
      }, 5000);
    });
    return await Promise.race([call(controller.signal), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
