import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { authControlHeight } from './auth-controls';
import styles from './auth-standalone.module.css';

import { AboutFeatures, type Feature } from '../about/about-features';
import { apiUrl } from '../homepage/api';
import { AuthPosters } from './auth-posters';

async function AuthFeatures() {
  const items = await fetch(apiUrl('/pages/about'), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) })
    .then(async response => response.ok ? response.json() as Promise<{ content?: { features?: { items?: Feature[] } } }> : null)
    .then(data => data?.content?.features?.items ?? []).catch(() => [] as Feature[]);
  return <><AuthPosters />{items.length > 0 && <AboutFeatures items={items} mutedIcons compactText loginLayout />}</>;
}

export function AuthShell({ mode, children, recoveryTitle }: {
  mode: 'login' | 'register' | 'recovery'; children: ReactNode; recoveryTitle?: string;
}) {
  const registering = mode === 'register';
  const recovering = mode === 'recovery';
  return (
    <main className={`${styles.viewport} ${recovering ? styles.recoveryViewport : styles.loginViewport}`} tabIndex={0} aria-labelledby="auth-title">
      <div className={`mx-auto grid min-h-full w-full items-center  gap-8 ${recovering ? 'max-w-189.5' : 'max-w-340 lg:grid-cols-[minmax(0,606px)_minmax(0,1fr)]'} ${recovering ? '' : styles.layout}`}>
        <section className={`w-full space-y-5 rounded-3xl border border-[#634d87]/65 bg-linear-to-br from-[#171722] to-[#302a3d] p-5 shadow-[inset_0_1px_8px_#bca3f52e] sm:px-8 ${recovering ? '' : styles.panel} ${recovering ? '' : styles.login}`}>
          <div className={recovering ? 'space-y-5' : styles.intro}>
            <div className={recovering ? '' : styles.logo}><Image src="/cin-plus.svg" alt="CIN+" width={120} height={48} unoptimized className="mx-auto h-auto w-24 sm:w-30" /></div>
            <div className="text-center">
              <h1 id="auth-title" className="text-xl">{recoveryTitle ?? (registering ? 'ثبت‌نام در سین‌پلاس' : 'ورود به پنل کاربری')}</h1>
              {registering && <p className="mt-2 text-sm">وارد حساب کاربری خود شوید.</p>}
            </div>
          </div>
          {!recovering && <nav aria-label="حساب کاربری" className={`grid ${authControlHeight} grid-cols-2 gap-1 rounded-3xl bg-[#191a25] py-2 text-center text-sm ring-1 ring-white/20 ring-inset`}>
            {([['/register', 'ثبت‌نام', registering], ['/login', 'ورود به پنل کاربری', !registering]] as const).map(([href, label, active]) =>
              <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                className={`grid cursor-pointer place-items-center rounded-[19px] border px-2 focus-visible:outline-2 focus-visible:outline-[#bca3f5] ${active ? 'border-[#6954BC] bg-[#2D254C]' : 'border-transparent text-white/75'}`}>{label}</Link>)}
          </nav>}
          {children}
        </section>
        {!recovering && <aside className={`min-w-0 w-full p-2 text-center lg:pr-22 ${styles.features}`}>
          <div className={styles.welcome}>
            <h2>به دنیای فیلم و سریال<br /><span>خوش‌آمدید</span></h2>
            <p>با ثبت‌نام در سین‌پلاس، به هزاران فیلم و سریال جذاب دسترسی داشته باشید و از تماشای آن‌ها لذت ببرید.</p>
          </div>
          <AuthFeatures />
        </aside>}
      </div>
    </main>
  );
}
