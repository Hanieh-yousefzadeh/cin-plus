export type GatewaySession = { kind: 'created'; reference: string } | { kind: 'rejected' };

export interface PaymentGateway {
  readonly provider: string;
  readonly merchantScope: string;
  // A thrown error or lost response never proves that a session was not created.
  // Only a definitive rejection may release the order for another attempt.
  createSession(input: {
    attemptId: string;
    amountToman: bigint;
    signal: AbortSignal;
  }): Promise<GatewaySession>;
  checkoutUrl(reference: string): string;
}

export class PaymentGatewayConfigurationError extends Error {}

export function paymentGatewayFromEnvironment(env: NodeJS.ProcessEnv = process.env): PaymentGateway | undefined {
  const gateway = env.SUBSCRIPTION_PAYMENT_GATEWAY;
  if (!gateway) return undefined;
  if (gateway !== 'mock' || (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test')) {
    throw new PaymentGatewayConfigurationError('Payment gateway configuration is unavailable in this environment.');
  }
  return {
    provider: 'mock',
    merchantScope: 'cin-plus-sandbox',
    // The reference is deterministic and has no connection to a real payment provider.
    async createSession({ attemptId, signal }) {
      signal.throwIfAborted();
      return { kind: 'created', reference: attemptId };
    },
    checkoutUrl(reference) {
      return 'https://checkout.cin-plus.test/payment/' + encodeURIComponent(reference);
    },
  };
}
