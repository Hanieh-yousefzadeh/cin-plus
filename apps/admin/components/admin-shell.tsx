'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { plannedPages } from '../lib/admin-navigation';
import { Brand } from './brand';
import { Icon, SidebarIcon } from './icon';

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const dashboardActive = pathname === '/';
  const catalogDestination = plannedPages.catalog;
  const catalogActive = pathname === catalogDestination.href;
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const logout = useRef<HTMLDialogElement>(null);
  const expanded = pinned || hovered;

  function closeMenu() {
    setPinned(false);
    setHovered(false);
  }

  function dismissMenu() {
    closeMenu();
    menuToggle.current?.focus();
  }

  return <div className="admin-shell" data-expanded={expanded}>
    <button type="button" className="sidebar-scrim" tabIndex={-1} aria-label="بستن منو"
      onClick={dismissMenu} />
    <aside className="sidebar" onPointerEnter={event => {
      if (event.pointerType === 'mouse' && window.matchMedia('(min-width: 641px) and (hover: hover)').matches) {
        setHovered(true);
      }
    }} onPointerLeave={() => setHovered(false)} onKeyDown={event => {
      if (event.key === 'Escape' && expanded) dismissMenu();
    }}>
      <button ref={menuToggle} type="button" className="sidebar-toggle" aria-expanded={expanded} aria-controls="admin-menu"
        aria-label={expanded ? 'جمع کردن منو' : 'باز کردن منو'} onClick={() => {
          if (expanded) closeMenu();
          else setPinned(true);
        }}>
        <Brand />
      </button>
      {expanded && <button type="button" className="sidebar-close" aria-label="بستن منو" onClick={dismissMenu}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>}
      <nav id="admin-menu" aria-label="منوی مدیریت">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Request the dashboard with the current session cookie. */}
        <a className={dashboardActive ? 'nav-item active' : 'nav-item'} href="/"
          aria-current={dashboardActive ? 'page' : undefined} aria-label="داشبورد" title="داشبورد">
          <SidebarIcon name="dashboard" /><span>داشبورد</span>
        </a>
        <Link className={catalogActive ? 'nav-item active' : 'nav-item'} href={catalogDestination.href}
          aria-current={catalogActive ? 'page' : undefined} aria-label={catalogDestination.title}
          title={catalogDestination.title} onClick={closeMenu}>
          <SidebarIcon name={catalogDestination.icon} /><span>{catalogDestination.title}</span>
        </Link>
        {plannedPages.sections.map(({ title, icon, href }) => {
          const active = pathname === href || (href === '/subscriptions' && pathname === '/payments');
          return <Link key={href} href={href}
            className={active ? 'nav-item active' : 'nav-item'} aria-current={active ? 'page' : undefined}
            aria-label={title} title={title} onClick={closeMenu}>
            <SidebarIcon name={icon} /><span>{title}</span>
          </Link>;
        })}
        <button type="button" className="nav-item" aria-label="خروج از حساب" title="خروج از حساب" aria-haspopup="dialog"
          onClick={() => logout.current?.showModal()}><SidebarIcon name="logout" /><span>خروج از حساب</span></button>
      </nav>
    </aside>
    <main className="workspace">{children}</main>
    <dialog ref={logout} className="logout-dialog" aria-labelledby="logout-title" aria-describedby="logout-text">
      <h2 id="logout-title"><Icon name="logout" /> خروج از حساب کاربری</h2>
      <p id="logout-text">از حساب خود خارج می‌شوید؟</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => logout.current?.close()}>انصراف</button>
        <form action="/api/admin/session/logout" method="post"><button className="primary" type="submit">خروج</button></form>
      </div>
    </dialog>
  </div>;
}
