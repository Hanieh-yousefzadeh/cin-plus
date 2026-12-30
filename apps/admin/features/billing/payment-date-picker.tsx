'use client';

import type { ComponentPropsWithoutRef } from 'react';
export { JalaliDatePicker as PaymentDatePicker } from '../../components/jalali-date-picker';

export function AutoPaymentSelect(props: ComponentPropsWithoutRef<'select'>) {
  return <select {...props} onChange={event => event.currentTarget.form?.requestSubmit()} />;
}
