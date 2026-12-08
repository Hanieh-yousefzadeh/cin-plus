import type { RefundVerifier } from '../finance/refunds.js';
import { durableMockStore, memoryMockStore, type MockPaymentStore } from './mock-store.js';
import type { Database } from '../user-auth/service.js';

export type GatewaySession = { kind: 'created'; reference: string } | { kind: 'rejected' };

export const paymentReconciliationDelaySeconds = 15;

export function gatewayReference(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 && value.length > 0 &&
    value.isWellFormed() && value.trim() === value && !/\p{Cc}/u.test(value);
}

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
  verifyRefunds?: RefundVerifier['verifyRefunds'];
  // Only a definitive rejection may release the order for another attempt.
  createSession(input: GatewayAttempt & { amountToman: bigint; signal: AbortSignal }): Promise<GatewaySession>;
  checkoutUrl(reference: string): string;
  // Query durable, non-consuming provider state. The same evidence must remain available for crash recovery.
  // Browser input and notifications are not evidence.
  verifyPayment(input: GatewayAttempt & { sessionReference: string | null; signal: AbortSignal }): Promise<GatewayVerification>;
}

export class PaymentGatewayConfigurationError extends Error {}

export function paymentGatewayFromEnvironment(env: NodeJS.ProcessEnv = process.env, database?: () => Database): PaymentGateway | undefined {
  if (!env.SUBSCRIPTION_PAYMENT_GATEWAY) return undefined;
  return mockPaymentSandbox(env, database ? durableMockStore(database) : undefined).gateway;
}

export function mockPaymentSandbox(env: NodeJS.ProcessEnv, store: MockPaymentStore = memoryMockStore()) {
  if (env.SUBSCRIPTION_PAYMENT_GATEWAY !== 'mock' || (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test')) {
    throw new PaymentGatewayConfigurationError('Payment gateway configuration is unavailable in this environment.');
  }
  const provider = 'mock';
  const merchantScope = 'cin-plus-sandbox';
  const gateway: PaymentGateway = {
    provider,
    merchantScope,
    async createSession({ attemptId, orderId, amountToman, signal }) {
      signal.throwIfAborted();
      const session = await store.start({ attempt_id: attemptId, order_id: orderId, amount: amountToman });
      if (session.order_id !== orderId || session.amount !== amountToman) {
        throw new Error('Mock payment correlation does not match the existing session.');
      }
      return { kind: 'created', reference: attemptId };
    },
    checkoutUrl(reference) {
      return 'https://checkout.cin-plus.test/payment/' + encodeURIComponent(reference);
    },
    async verifyPayment({ attemptId, signal }) {
      signal.throwIfAborted();
      const session = await store.find(attemptId);
      if (!session || session.outcome === 'pending') return { kind: 'pending' };
      const identity = { provider, merchantScope, attemptId, orderId: session.order_id, sessionReference: attemptId };
      if (session.outcome !== 'paid') return { kind: session.outcome, ...identity };
      if (!session.receipt_ref || !session.settled_at) throw new Error('Mock settlement is incomplete.');
      return {
        ...identity, kind: 'paid', receiptReference: session.receipt_ref, amount: session.amount,
        unit: 'toman', paidAt: session.settled_at,
      };
    },
  };
  return {
    gateway,
    // Trusted in-process fixture, never an HTTP operation.
    async settle(attemptId: string, outcome: 'paid' | 'failed' | 'cancelled' | 'expired') {
      if (!await store.settle(attemptId, outcome)) throw new Error('Mock session cannot be settled.');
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
