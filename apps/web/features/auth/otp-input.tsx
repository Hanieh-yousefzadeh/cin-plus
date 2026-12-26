'use client';

import { useEffect, useRef, useState } from 'react';

export function otpDigits(value: string) {
  return value.replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 15)).replace(/[^0-9]/g, '');
}

export function useResendCountdown() {
  const [seconds, setSeconds] = useState(0);
  const [deadline, setDeadline] = useState(0);
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [deadline]);
  return { seconds, start: (duration: number) => {
    setSeconds(duration);
    setDeadline(Date.now() + duration * 1000);
  } };
}

export function OtpInput() {
  const [digits, setDigits] = useState<string[]>(() => Array<string>(6).fill(''));
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  function write(index: number, value: string) {
    const normalized = otpDigits(value).slice(0, 6);
    if (!normalized && value) return;
    const start = normalized.length === 6 ? 0 : index;
    setDigits(previous => previous.map((digit, position) => {
      if (!normalized) return position === index ? '' : digit;
      return normalized[position - start] ?? digit;
    }));
    if (normalized) inputs.current[Math.min(start + normalized.length, 5)]?.focus();
  }

  return <fieldset className="min-w-0 space-y-2">
    <legend className="text-sm">کد شش‌رقمی تأیید موبایل</legend>
    <input type="hidden" name="code" value={digits.join('')} />
    <div dir="ltr" className="grid grid-cols-6 gap-1.5 sm:gap-2">
      {digits.map((digit, index) => <input key={index} ref={element => { inputs.current[index] = element; }}
        type="text" inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'}
        aria-label={`رقم ${index + 1} از ۶`} value={digit} pattern="[0-9]" required
        className="min-h-11 w-full min-w-0 rounded-xl border border-white/20 bg-[#191a25] text-center text-sm text-white shadow-[inset_0_0_4px_#ffffff50] focus-visible:outline-2 focus-visible:outline-[#bca3f5]"
        onFocus={event => event.currentTarget.select()}
        onChange={event => write(index, event.currentTarget.value)}
        onPaste={event => {
          event.preventDefault();
          write(index, event.clipboardData.getData('text'));
        }}
        onKeyDown={event => {
          if (event.key === 'Backspace' && !digit && index > 0) {
            event.preventDefault();
            write(index - 1, '');
            inputs.current[index - 1]?.focus();
          }
        }} />)}
    </div>
  </fieldset>;
}
