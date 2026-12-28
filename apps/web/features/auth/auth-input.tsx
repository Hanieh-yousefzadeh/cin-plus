'use client';

import { useId, useState, type InputHTMLAttributes } from 'react';
import { fieldStyle } from './auth-controls';

type Props = InputHTMLAttributes<HTMLInputElement> & {
  error?: string;
  success?: string;
  label: string;
  icon: 'user' | 'email' | 'phone' | 'password';
};

export function AuthInput({ label, icon, error, success, className = '', ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const feedbackId = useId();
  const [invalid, setInvalid] = useState('');
  function validate(input: HTMLInputElement) {
    if (input.validity.valueMissing) return label + ' را وارد کنید.';
    if (!input.validity.valid) return label + ' وارد شده نامعتبر است.';
    return '';
  }
  const message = error || invalid;
  const password = props.type === 'password';
  const phone = props.type === 'tel';

  return <div data-auth-field className="relative min-w-0">
    <div className="relative"><label className="block">
    <span className="sr-only">{label}</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      className="pointer-events-none absolute inset-s-4 top-1/2 size-5 -translate-y-1/2 text-white/75">
      {icon === 'user' ? <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>
        : icon === 'email' ? <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>
        : icon === 'phone' ? <path d="M5 3h3l2 5-2 2c1.3 2.7 3.3 4.7 6 6l2-2 5 2v3c0 1.1-.9 2-2 2C10 20 4 14 3 5c0-1.1.9-2 2-2Z" />
        : <><path d="M14.5 3a6.5 6.5 0 0 0-5.8 9.4L2 19v3h3v-2h3v-3h2l2.4-2.4A6.5 6.5 0 1 0 14.5 3Z" /><circle cx="16" cy="8" r="1" /></>}
    </svg>
    <input {...props} aria-invalid={message ? true : undefined} data-valid={!message && success ? true : undefined} aria-describedby={message || success ? feedbackId : undefined}
      onInvalid={event => {
        event.preventDefault();
        setInvalid(validate(event.currentTarget));
        if (event.currentTarget.form?.querySelector(':invalid') === event.currentTarget) event.currentTarget.focus();
      }}
      onBlur={event => setInvalid(validate(event.currentTarget))}
      onChange={event => { if (invalid) setInvalid(validate(event.currentTarget)); props.onChange?.(event); }} type={password && visible ? 'text' : props.type} placeholder={label}
      dir={phone ? 'ltr' : props.dir}
      className={`${fieldStyle} ${className} ${phone ? 'pr-12 text-right' : 'ps-12 text-start'} placeholder:text-white/75 ${password ? 'pe-12' : ''}`} />
    </label>
    {password && <button type="button" onClick={() => setVisible(value => !value)}
      aria-label={visible ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور'}
      className="absolute inset-e-2 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded text-white focus-visible:outline-2 focus-visible:outline-[#bca3f5]">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-6">
        {visible ? <><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>
          : <path d="M3 9c2.4 3 5.4 4.5 9 4.5S18.6 12 21 9M6.5 12l-2 2.5m5-1.2-1 3m6-3 1 3m2-4.3 2 2.5" />}
      </svg>
    </button>}</div>
    {(message || success) && <AuthFeedback id={feedbackId} success={!message}>{message || success || ''}</AuthFeedback>}
  </div>;
}

export function AuthFeedback({ children, id, success = false }: { children: string; id?: string; success?: boolean }) {
  return <p id={id} role={success ? 'status' : 'alert'} data-auth-feedback={success ? 'success' : 'error'}>
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor">
      <circle cx="8" cy="8" r="6.5" /><path d={success ? 'm4.5 8 2.3 2.3 4.7-5' : 'M8 4v5m0 1.5v1'} />
    </svg>{children}
  </p>;
}
