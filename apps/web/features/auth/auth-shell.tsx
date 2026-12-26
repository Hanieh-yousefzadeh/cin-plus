import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';
import styles from './auth-standalone.module.css';

export function AuthShell({ mode, children, features, recoveryTitle }: {
  mode: 'login' | 'register' | 'recovery'; children: ReactNode; features?: ReactNode; recoveryTitle?: string;
}) {
  const registering = mode === 'register';
  const recovering = mode === 'recovery';
  const content =
    <main className={`${styles.viewport} ${recovering ? styles.recoveryViewport : mode === 'login' ? styles.loginViewport : ''}`} tabIndex={0} aria-labelledby="auth-title">
      <div className={`mx-auto grid min-h-full w-full items-center gap-8 ${!recovering && features ? mode === 'login' ? 'max-w-310 lg:grid-cols-[minmax(0,606px)_minmax(0,1fr)]' : 'max-w-300 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : recovering ? 'max-w-189.5' : 'max-w-160'} ${recovering ? '' : styles.layout}`}>
        <section className={`w-full space-y-4 rounded-3xl border border-[#634d87]/65 bg-linear-to-br from-[#171722] to-[#302a3d] p-5 shadow-[inset_0_1px_8px_#bca3f52e] sm:px-8 ${recovering ? '' : styles.panel} ${registering ? styles.registration : recovering ? '' : styles.login}`}>
          <div className={recovering ? '' : styles.logo}><Image src="/cin-plus.svg" alt="CIN+" width={120} height={48} unoptimized className="mx-auto h-auto w-24 sm:w-30" /></div>
          <h1 id="auth-title" className="text-center text-xl font-bold">{recoveryTitle ?? (registering ? 'ثبت‌نام در سین‌پلاس' : 'ورود به پنل کاربری')}</h1>
          {!recovering && <nav aria-label="حساب کاربری" className="grid grid-cols-2 gap-1 rounded-3xl border border-white/20 bg-[#191a25] p-1 text-center text-sm">
            {([['/register', 'ثبت‌نام', registering], ['/login', 'ورود به پنل کاربری', !registering]] as const).map(([href, label, active]) =>
              <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                className={`cursor-pointer rounded-[19px] border px-2 py-2 focus-visible:outline-2 focus-visible:outline-[#bca3f5] ${active ? 'border-[#a879ee] bg-[#302449]' : 'border-transparent text-white/75'}`}>{label}</Link>)}
          </nav>}
          {children}
        </section>
        {features && <aside className={`min-w-0 space-y-6 p-2 text-center lg:p-6 ${styles.features}`}>
          <div className={styles.welcome}>
            <h2>به دنیای فیلم و سریال<br /><span>خوش‌آمدید</span></h2>
            <p>با ثبت‌نام در سین‌پلاس، به هزاران فیلم و سریال جذاب دسترسی داشته باشید و از تماشای آن‌ها لذت ببرید.</p>
          </div>
          {features}
        </aside>}
      </div>
    </main>;
  if (!recovering) return content;
  return <div dir="rtl" lang="fa" className="flex h-dvh flex-col overflow-hidden">
    <div className="hidden shrink-0 sm:block"><HomeHeader /></div>
    {content}
    <div className="hidden w-full shrink-0 sm:block"><HomeFooter /></div>
  </div>;
}
