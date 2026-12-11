import { randomUUID } from 'node:crypto';
import type { MockPaymentOutcome } from '../generated/prisma/client.ts';
import type { Database } from '../user-auth/service.ts';

type Session = {
  attempt_id: string;
  order_id: string;
  amount: bigint;
  outcome: MockPaymentOutcome;
  receipt_ref: string | null;
  settled_at: Date | null;
};

export type MockPaymentStore = {
  start(data: Pick<Session, 'attempt_id' | 'order_id' | 'amount'>): Promise<Session>;
  find(attemptId: string): Promise<Session | undefined>;
  settle(attemptId: string, outcome: Exclude<MockPaymentOutcome, 'pending'>): Promise<boolean>;
};

function settlement(outcome: Exclude<MockPaymentOutcome, 'pending'>) {
  return { outcome, receipt_ref: outcome === 'paid' ? randomUUID() : null, settled_at: new Date() };
}

export function durableMockStore(database: () => Database): MockPaymentStore {
  return {
    async start(data) {
      const sessions = database().mockPaymentSession;
      await sessions.createMany({ data, skipDuplicates: true });
      return sessions.findUniqueOrThrow({ where: { attempt_id: data.attempt_id } });
    },
    async find(attempt_id) {
      return await database().mockPaymentSession.findUnique({ where: { attempt_id } }) ?? undefined;
    },
    async settle(attempt_id, outcome) {
      const { count } = await database().mockPaymentSession.updateMany({
        where: { attempt_id, outcome: 'pending' }, data: settlement(outcome),
      });
      return count === 1;
    },
  };
}

export function memoryMockStore(): MockPaymentStore {
  const sessions = new Map<string, Session>();
  return {
    async start(data) {
      const current = sessions.get(data.attempt_id);
      if (current) return current;
      const session = { ...data, outcome: 'pending' as const, receipt_ref: null, settled_at: null };
      sessions.set(data.attempt_id, session);
      return session;
    },
    async find(attemptId) { return sessions.get(attemptId); },
    async settle(attemptId, outcome) {
      const session = sessions.get(attemptId);
      if (!session || session.outcome !== 'pending') return false;
      sessions.set(attemptId, { ...session, ...settlement(outcome) });
      return true;
    },
  };
}
