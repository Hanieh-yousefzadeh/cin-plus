import { BillingPage } from '../../../features/billing/billing-page';

export default async function PaymentsPage({ searchParams }: {
  searchParams: Promise<{ cursor?: string | string[] }>;
}) {
  return <BillingPage section="payments" cursor={(await searchParams).cursor} />;
}
