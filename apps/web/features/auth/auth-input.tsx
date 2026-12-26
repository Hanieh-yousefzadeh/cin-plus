import type { InputHTMLAttributes } from 'react';

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  icon: 'user' | 'email' | 'phone' | 'password';
};

export function AuthInput({ label, icon, className = '', ...props }: Props) {
  return <label className="relative block min-w-0">
    <span className="sr-only">{label}</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      className="pointer-events-none absolute inset-s-4 top-1/2 size-5 -translate-y-1/2 text-white/75">
      {icon === 'user' ? <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>
        : icon === 'email' ? <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>
        : icon === 'phone' ? <path d="M5 3h3l2 5-2 2c1.3 2.7 3.3 4.7 6 6l2-2 5 2v3c0 1.1-.9 2-2 2C10 20 4 14 3 5c0-1.1.9-2 2-2Z" />
        : <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>}
    </svg>
    <input {...props} placeholder={label} className={`${className} ps-12 text-start placeholder:text-white/70`} />
  </label>;
}
