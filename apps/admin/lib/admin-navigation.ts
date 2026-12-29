import type { SidebarIconName } from '../components/icon';

export const plannedPages = {
  catalog: { title: 'فیلم و سریال', href: '/catalogs', icon: 'cinema' },
  sections: [
    { title: 'اشتراک‌ و پرداخت', href: '/subscriptions', icon: 'crown' },
    { title: 'افزودن محتوای جدید', href: '/add-content', icon: 'add' },
    { title: 'مدیریت پخش آنلاین', href: '/playback', icon: 'play' },
    { title: 'مدیریت صفحه اصلی', href: '/homepage', icon: 'home' },
    { title: 'درخواست‌ها و نظرات', href: '/requests-and-comments', icon: 'comment' },
    { title: 'درباره ما', href: '/about', icon: 'info' },
  ] satisfies readonly { title: string; href: string; icon: SidebarIconName }[],
} as const;
