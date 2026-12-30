import { BillingPage } from '../../../features/billing/billing-page';
import { readPaymentFilters, type PaymentSearchParams } from '../../../features/billing/payment-filters';

export default async function PaymentsPage({ searchParams }: {
  searchParams: Promise<PaymentSearchParams>;
}) {
  return <BillingPage section="payments" filters={readPaymentFilters(await searchParams)} />;
}
