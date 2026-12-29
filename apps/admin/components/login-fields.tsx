'use client';

import { useState } from 'react';

export function LoginFields() {
  const [passwordVisible, setPasswordVisible] = useState(false);

  return <>
    <div className="admin-login-field">
      <label className="visually-hidden" htmlFor="admin-identifier">نام کاربری</label>
      <svg className="admin-login-field-icon" viewBox="910 504 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M926 510.75C926 512.959 924.209 514.75 922 514.75C919.791 514.75 918 512.959 918 510.75C918 508.541 919.791 506.75 922 506.75C924.209 506.75 926 508.541 926 510.75Z" />
        <path d="M915 523.75H929C929.265 523.75 929.52 523.645 929.707 523.457C929.895 523.27 930 523.015 930 522.75C930 519.75 926.4 517.5 922 517.5C917.6 517.5 914 519.75 914 522.75C914 523.015 914.105 523.27 914.293 523.457C914.48 523.645 914.735 523.75 915 523.75Z" />
      </svg>
      <input id="admin-identifier"  name="identifier" autoComplete="username" placeholder="نام کاربری" required />
    </div>
    <div className="admin-login-field admin-login-password">
      <label className="visually-hidden" htmlFor="admin-password">رمز عبور</label>
      <svg className="admin-login-field-icon" viewBox="910 584 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M927.5 590L926.5 591M925.5 598C926.795 598 928.056 597.58 929.093 596.804C930.13 596.028 930.888 594.937 931.254 593.695C931.62 592.452 931.574 591.125 931.123 589.911C930.671 588.697 929.84 587.661 928.751 586.959C927.663 586.256 926.377 585.925 925.085 586.014C923.792 586.103 922.564 586.608 921.582 587.454C920.601 588.299 919.92 589.439 919.64 590.704C919.36 591.968 919.497 593.29 920.03 594.47L912.5 602V605H915.5V603H917.5V601H919.5L923.03 597.47C923.784 597.81 924.62 598 925.5 598Z" />
      </svg>
      <input id="admin-password" name="password" type={passwordVisible ? 'text' : 'password'}
        autoComplete="current-password" placeholder="رمز عبور" required />
      <button className="admin-login-visibility" type="button" aria-label="نمایش رمز عبور"
        aria-pressed={passwordVisible} aria-controls="admin-password"
        onClick={() => setPasswordVisible(visible => !visible)}>
        {passwordVisible ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z" />
          <circle cx="12" cy="12" r="2.5" />
        </svg> : <svg viewBox="506 584 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M509 591.5C509.317 592.11 509.798 592.675 510.411 593.177C512.13 594.586 514.889 595.5 518 595.5C521.111 595.5 523.869 594.586 525.588 593.177C526.202 592.675 526.683 592.11 527 591.5M520.489 595.5L521.524 599.363M524.677 594.177L527.505 597.005M508.5 597.005L511.328 594.177M514.464 599.364L515.499 595.5" />
        </svg>}
      </button>
    </div>
  </>;
}
