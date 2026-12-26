import type { ReactNode } from 'react';
import { HomeHeader } from '../../components/home-header';
import { HomeFooter } from '../../components/home-footer';

export default function WebsiteLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh flex-col">
    <HomeHeader />
    <div className="min-w-0 flex-1">{children}</div>
    <HomeFooter />
  </div>;
}
